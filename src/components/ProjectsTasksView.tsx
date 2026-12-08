import React, { useMemo, useState } from 'react';
import {
  Archive,
  Briefcase,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Clock,
  Folder,
  FolderOpen,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import {
  formatCurrency,
  formatDecimalHours,
  formatHoursMinutes,
  formatMinutesAsDuration,
  formatShortDate,
} from '../lib/formatters';
import {
  FIELD_LIMITS,
  PROJECT_PALETTE,
  type BillingType,
  type Project,
  type Task,
  type TaskPriority,
  type TaskStatus,
} from '../types/models';

interface ProjectsTasksViewProps {
  onStartTaskTimer: (task: Task) => void;
}

const STATUS_LABELS: Record<TaskStatus, string> = {
  todo: 'To Do',
  in_progress: 'In Progress',
  done: 'Done',
};

const PRIORITY_LABELS: Record<TaskPriority, string> = {
  high: 'High',
  medium: 'Medium',
  low: 'Low',
};

export function ProjectsTasksView({ onStartTaskTimer }: ProjectsTasksViewProps) {
  const {
    settings,
    clients,
    projects,
    tasks,
    timeEntries,
    activeTimer,
    createClient,
    renameClient,
    deleteClient,
    createProject,
    updateProject,
    toggleProjectStatus,
    deleteProject,
    createTask,
    updateTask,
    setTaskStatus,
    deleteTask,
  } = useWorkspace();

  const [selectedClientFilter, setSelectedClientFilter] = useState<string>('all');
  const [selectedProjectFilter, setSelectedProjectFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | TaskStatus>('all');
  const [priorityFilter, setPriorityFilter] = useState<'all' | TaskPriority>('all');
  const [archivedFolderOpen, setArchivedFolderOpen] = useState(false);
  const [completedFolderOpen, setCompletedFolderOpen] = useState(false);
  const [taskSearch, setTaskSearch] = useState('');

  // Client category expand/collapse & inline creation/editing
  const [collapsedClients, setCollapsedClients] = useState<Record<string, boolean>>({});
  const [addingClient, setAddingClient] = useState(false);
  const [newClientName, setNewClientName] = useState('');
  const [renamingClientId, setRenamingClientId] = useState<string | null>(null);
  const [renameClientDraft, setRenameClientDraft] = useState('');
  const [confirmDeleteClientId, setConfirmDeleteClientId] = useState<string | null>(null);

  // Quick-add task inline state
  const [quickTaskTitle, setQuickTaskTitle] = useState('');
  const [quickTaskProjectId, setQuickTaskProjectId] = useState('');

  // Modals
  const [projectModalOpen, setProjectModalOpen] = useState(false);
  const [editingProject, setEditingProject] = useState<Project | null>(null);
  const [taskModalOpen, setTaskModalOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [confirmDeleteProjectId, setConfirmDeleteProjectId] = useState<string | null>(null);
  const [confirmDeleteTaskId, setConfirmDeleteTaskId] = useState<string | null>(null);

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

  const activeProjects = useMemo(
    () => projects.filter((p) => p.status === 'active'),
    [projects]
  );

  const archivedProjects = useMemo(
    () => projects.filter((p) => p.status === 'archived'),
    [projects]
  );

  const visibleProjects = activeProjects;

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
      map.set(e.projectId, (map.get(e.projectId) ?? 0) + e.durationSeconds);
    }
    return map;
  }, [timeEntries]);

  const secondsByTask = useMemo(() => {
    const map = new Map<string, number>();
    for (const e of timeEntries) {
      if (e.taskId) {
        map.set(e.taskId, (map.get(e.taskId) ?? 0) + e.durationSeconds);
      }
    }
    return map;
  }, [timeEntries]);

  // Group visible projects under Client Categories
  const clientCategories = useMemo(() => {
    const byClientId = new Map<string, Project[]>();
    for (const c of clients) {
      byClientId.set(c.id, []);
    }

    const unassigned: Project[] = [];
    for (const proj of visibleProjects) {
      if (proj.clientId && byClientId.has(proj.clientId)) {
        byClientId.get(proj.clientId)!.push(proj);
      } else {
        const matchByName = clients.find(
          (c) => c.name.toLowerCase() === (proj.client || '').toLowerCase()
        );
        if (matchByName) {
          byClientId.get(matchByName.id)!.push(proj);
        } else {
          unassigned.push(proj);
        }
      }
    }

    const categories = clients.map((client) => {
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
  }, [clients, visibleProjects, secondsByProject]);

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

  const handleSaveRenameClient = async (clientId: string) => {
    const cleaned = renameClientDraft.trim();
    if (cleaned) {
      await renameClient(clientId, cleaned);
    }
    setRenamingClientId(null);
    setRenameClientDraft('');
  };

  const openNewProjectModal = (preselectedClientId?: string) => {
    setEditingProject(null);
    setPName('');
    const resolvedClientId =
      preselectedClientId && preselectedClientId !== '__unassigned__'
        ? preselectedClientId
        : selectedClientFilter !== 'all' && selectedClientFilter !== '__unassigned__'
          ? selectedClientFilter
          : clients[0]?.id || '__new__';
    setPClientId(resolvedClientId);
    setPClientCustom('');
    setPColor(PROJECT_PALETTE[projects.length % PROJECT_PALETTE.length]);
    setPBillingType('fixed');
    setPRate(String(settings?.defaultHourlyRate ?? 95));
    setPFixedAmount('2000');
    setPBudget('40');
    setPDeadline('');
    setProjectModalOpen(true);
  };

  const openEditProjectModal = (proj: Project) => {
    setEditingProject(proj);
    setPName(proj.name);
    const matchedClient =
      (proj.clientId && clientMap.get(proj.clientId)) ||
      clients.find((c) => c.name.toLowerCase() === (proj.client || '').toLowerCase());
    if (matchedClient) {
      setPClientId(matchedClient.id);
      setPClientCustom('');
    } else {
      setPClientId('__new__');
      setPClientCustom(proj.client || '');
    }
    setPColor(proj.color);
    setPBillingType(proj.billingType || 'hourly');
    setPRate(String(proj.hourlyRate));
    setPFixedAmount(String(proj.fixedAmount || 0));
    setPBudget(String(proj.budgetHours));
    setPDeadline(proj.deadline || '');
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

      const payload = {
        name: pName.trim(),
        client: clientName,
        clientId: selectedClientObj?.id,
        color: pColor,
        billingType: pBillingType,
        hourlyRate: pBillingType === 'hourly' ? Number(pRate) || 0 : 0,
        fixedAmount: pBillingType === 'fixed' ? Number(pFixedAmount) || 0 : 0,
        budgetHours: Number(pBudget) || 0,
        deadline: pDeadline,
      };
      if (editingProject) {
        await updateProject(editingProject.id, payload);
      } else {
        await createProject(payload);
      }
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
    setEditingTask(null);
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

  const openEditTaskModal = (task: Task) => {
    setEditingTask(task);
    setTProjectId(task.projectId);
    setTTitle(task.title);
    setTNotes(task.notes);
    setTPriority(task.priority);
    setTStatus(task.status);
    setTEstimate(String(task.estimatedMinutes));
    setTDueDate(task.dueDate);
    setTaskModalOpen(true);
  };

  const handleSaveTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tTitle.trim() || !tProjectId) return;
    setSavingTask(true);
    try {
      const payload = {
        projectId: tProjectId,
        title: tTitle.trim(),
        notes: tNotes.trim(),
        priority: tPriority,
        status: tStatus,
        estimatedMinutes: Number(tEstimate) || 0,
        dueDate: tDueDate,
      };
      if (editingTask) {
        await updateTask(editingTask.id, payload, editingTask.completedAt);
      } else {
        await createTask(payload);
      }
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
      priority: 'medium',
      status: 'todo',
      estimatedMinutes: 60,
      dueDate: '',
    });
    setQuickTaskTitle('');
  };

  const filteredTasks = useMemo(() => {
    const q = taskSearch.trim().toLowerCase();
    const statusRank: Record<TaskStatus, number> = { in_progress: 0, todo: 1, done: 2 };
    const priorityRank: Record<TaskPriority, number> = { high: 0, medium: 1, low: 2 };

    return tasks
      .filter((t) => {
        if (selectedProjectFilter !== 'all') {
          if (t.projectId !== selectedProjectFilter) return false;
        } else if (selectedClientFilter !== 'all') {
          if (projectClientCategoryMap.get(t.projectId) !== selectedClientFilter) {
            return false;
          }
        }
        if (statusFilter !== 'all' && t.status !== statusFilter) return false;
        if (priorityFilter !== 'all' && t.priority !== priorityFilter) return false;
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
      })
      .sort((a, b) => {
        if (statusRank[a.status] !== statusRank[b.status]) {
          return statusRank[a.status] - statusRank[b.status];
        }
        if (priorityRank[a.priority] !== priorityRank[b.priority]) {
          return priorityRank[a.priority] - priorityRank[b.priority];
        }
        return (a.dueDate || '9999-12-31').localeCompare(b.dueDate || '9999-12-31');
      });
  }, [
    tasks,
    selectedClientFilter,
    selectedProjectFilter,
    statusFilter,
    priorityFilter,
    taskSearch,
    projectMap,
    projectClientCategoryMap,
  ]);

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
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Clients &amp; Projects
            </h2>
            <p className="text-[12.5px] text-slate-500 dark:text-slate-400 mt-0.5">
              Organized by client category. Click any client or project to filter work tasks below.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => setAddingClient((v) => !v)}
              className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-slate-700 dark:text-[#CBD5E1] bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg transition-colors whitespace-nowrap"
            >
              <Briefcase className="w-3.5 h-3.5" />
              New Client
            </button>
            <button
              type="button"
              onClick={() => openNewProjectModal()}
              className="min-h-[38px] inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap"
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
            className="bg-white dark:bg-slate-900 border border-blue-200 dark:border-blue-900/70 rounded-xl p-5 flex flex-col sm:flex-row items-stretch sm:items-center gap-3"
          >
            <div className="flex items-center gap-2 text-[12.5px] font-medium text-slate-700 dark:text-slate-300 shrink-0">
              <Briefcase className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <span>New Client Category</span>
            </div>
            <input
              type="text"
              autoFocus
              maxLength={FIELD_LIMITS.PROJECT_CLIENT_MAX}
              value={newClientName}
              onChange={(e) => setNewClientName(e.target.value)}
              placeholder="e.g. Northstar Logistics, Acme Studio, Personal..."
              className="flex-1 min-h-[36px] px-3 py-1.5 text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
              required
            />
            <div className="flex items-center gap-2">
              <button
                type="submit"
                className="min-h-[36px] px-4 py-1.5 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap"
              >
                Create Client
              </button>
              <button
                type="button"
                onClick={() => {
                  setAddingClient(false);
                  setNewClientName('');
                }}
                className="min-h-[36px] px-3 py-1.5 text-sm font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 rounded-lg"
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        {/* Client Categories with Nested Project Lists */}
        {clientCategories.length === 0 ? (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center">
            <p className="text-sm text-slate-600 dark:text-slate-400 mb-4">
              Create your first client category and add projects underneath to organize tasks, hourly rates, and fixed-price work.
            </p>
            <div className="inline-flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => setAddingClient(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-100 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-lg whitespace-nowrap"
              >
                <Briefcase className="w-3.5 h-3.5" />
                Create Client
              </button>
              <button
                type="button"
                onClick={() => openNewProjectModal()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg whitespace-nowrap"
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
              const isRenaming = renamingClientId === category.id;

              return (
                <div
                  key={category.id}
                  className={`bg-white dark:bg-slate-900 rounded-xl border overflow-hidden transition-colors ${
                    isClientSelected
                      ? 'border-blue-600 dark:border-blue-500 ring-1 ring-blue-600/20 dark:ring-blue-500/30'
                      : 'border-slate-200 dark:border-slate-800'
                  }`}
                >
                  {/* Client Category Header */}
                  <div className="px-5 py-3.5 bg-slate-50/80 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={() => toggleClientCollapse(category.id)}
                        aria-label={isCollapsed ? `Expand ${category.name}` : `Collapse ${category.name}`}
                        className="p-1 text-slate-400 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 rounded-md shrink-0"
                      >
                        {isCollapsed ? (
                          <ChevronRight className="w-4 h-4" />
                        ) : (
                          <ChevronDown className="w-4 h-4" />
                        )}
                      </button>

                      <Briefcase className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />

                      {isRenaming ? (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            void handleSaveRenameClient(category.id);
                          }}
                          className="flex items-center gap-1.5 flex-1 max-w-xs"
                        >
                          <input
                            type="text"
                            autoFocus
                            maxLength={FIELD_LIMITS.PROJECT_CLIENT_MAX}
                            value={renameClientDraft}
                            onChange={(e) => setRenameClientDraft(e.target.value)}
                            className="w-full px-2.5 py-1 text-sm bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-blue-500 rounded-md focus:outline-none"
                          />
                          <button
                            type="submit"
                            aria-label="Save client name"
                            className="p-1.5 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 rounded-md"
                          >
                            <Check className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setRenamingClientId(null);
                              setRenameClientDraft('');
                            }}
                            aria-label="Cancel rename"
                            className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-100 rounded-md"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </form>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleSelectClientCategory(category.id)}
                          className="text-left min-w-0 group flex items-baseline gap-2.5"
                        >
                          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors truncate">
                            {category.name}
                          </h3>
                          <span className="text-[12.5px] font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                            {category.projects.length}{' '}
                            {category.projects.length === 1 ? 'project' : 'projects'}
                          </span>
                        </button>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-3 shrink-0">
                      <div className="hidden sm:flex items-center gap-3 text-[12.5px] font-mono tabular-nums text-slate-600 dark:text-slate-400 pr-2 border-r border-slate-200 dark:border-slate-700">
                        <span>{formatDecimalHours(category.totalSeconds)}</span>
                        {category.totalValue > 0 && (
                          <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                            {formatCurrency(category.totalValue)}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1">
                        {!category.isUnassigned && (
                          <button
                            type="button"
                            onClick={() => openNewProjectModal(category.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-sm font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/50 rounded-md transition-colors whitespace-nowrap"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            Add Project
                          </button>
                        )}
                        {!category.isUnassigned && (
                          <button
                            type="button"
                            onClick={() => {
                              setRenamingClientId(category.id);
                              setRenameClientDraft(category.name);
                            }}
                            aria-label={`Rename ${category.name}`}
                            className="p-1.5 text-slate-400 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-200/70 dark:hover:bg-slate-700 rounded-md"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {!category.isUnassigned &&
                          (confirmDeleteClientId === category.id ? (
                            <button
                              type="button"
                              onClick={() => {
                                void deleteClient(category.id);
                                if (selectedClientFilter === category.id) {
                                  setSelectedClientFilter('all');
                                  setSelectedProjectFilter('all');
                                }
                                setConfirmDeleteClientId(null);
                              }}
                              className="px-2 py-1 text-sm font-medium text-white bg-red-600 hover:bg-red-700 rounded-md whitespace-nowrap"
                            >
                              Delete
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteClientId(category.id)}
                              aria-label={`Delete ${category.name}`}
                              className="p-1.5 text-slate-400 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50 rounded-md"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          ))}
                      </div>
                    </div>
                  </div>

                  {/* Project List inside Client Category */}
                  {!isCollapsed && (
                    category.projects.length === 0 ? (
                      <div className="px-6 py-5 flex items-center justify-between gap-3 text-[12.5px] text-slate-500 dark:text-slate-400">
                        <span>No projects under {category.name} yet.</span>
                        {!category.isUnassigned && (
                          <button
                            type="button"
                            onClick={() => openNewProjectModal(category.id)}
                            className="inline-flex items-center gap-1 font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            Add first project
                          </button>
                        )}
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                        {category.projects.map((project) => {
                          const loggedSeconds = secondsByProject.get(project.id) ?? 0;
                          const loggedHours = loggedSeconds / 3600;
                          const budgetPercent =
                            project.budgetHours > 0
                              ? Math.min(100, Math.round((loggedHours / project.budgetHours) * 100))
                              : 0;
                          const isOverBudget =
                            project.budgetHours > 0 && loggedHours > project.budgetHours;
                          const openCount = tasks.filter(
                            (t) => t.projectId === project.id && t.status !== 'done'
                          ).length;
                          const totalTaskCount = tasks.filter(
                            (t) => t.projectId === project.id
                          ).length;
                          const isSelected = selectedProjectFilter === project.id;

                          return (
                            <div
                              key={project.id}
                              onClick={() => handleSelectProjectRow(project.id, category.id)}
                              className={`px-5 py-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 cursor-pointer transition-colors ${
                                isSelected
                                  ? 'bg-blue-50/70 dark:bg-blue-950/35'
                                  : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/40'
                              } ${project.status === 'archived' ? 'opacity-70' : ''}`}
                            >
                              {/* Left: Project Name, Basis & Open Tasks */}
                              <div className="flex items-start gap-3 min-w-0 flex-1">
                                <span
                                  className="w-2.5 h-2.5 rounded-[2px] shrink-0 mt-1.5"
                                  style={{ backgroundColor: project.color }}
                                  aria-hidden="true"
                                />
                                <div className="min-w-0 flex-1">
                                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                    <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                                      {project.name}
                                    </h4>
                                    <span className="text-[12.5px] text-slate-500 dark:text-slate-400">
                                      · {project.billingType === 'fixed' ? 'Project Basis' : 'Hourly Basis'}
                                    </span>
                                    {project.status === 'archived' && (
                                      <span className="text-[12.5px] text-amber-600 dark:text-amber-400 font-medium">
                                        · Archived
                                      </span>
                                    )}
                                  </div>
                                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1 text-[12.5px] text-slate-500 dark:text-slate-400">
                                    <span>
                                      {openCount} open / {totalTaskCount} total{' '}
                                      {totalTaskCount === 1 ? 'task' : 'tasks'}
                                    </span>
                                    {project.budgetHours > 0 && (
                                      <span className="inline-flex items-center gap-2">
                                        <span className="w-16 h-1.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden inline-block align-middle">
                                          <span
                                            className="block h-full rounded-full"
                                            style={{
                                              width: `${budgetPercent}%`,
                                              backgroundColor: isOverBudget
                                                ? '#DC2626'
                                                : project.color,
                                            }}
                                          />
                                        </span>
                                        <span
                                          className={`font-mono tabular-nums ${
                                            isOverBudget
                                              ? 'text-red-600 dark:text-red-400 font-medium'
                                              : ''
                                          }`}
                                        >
                                          {Math.round((loggedHours / project.budgetHours) * 100)}% of{' '}
                                          {project.budgetHours}h
                                        </span>
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </div>

                              {/* Middle: Project Economics (Value / Rate / Hours Tracked) */}
                              <div className="grid grid-cols-3 gap-4 sm:gap-6 pl-5 lg:pl-0 shrink-0 text-[12.5px]">
                                {project.billingType === 'fixed' ? (
                                  <>
                                    <div>
                                      <p className="text-[12.5px] text-slate-500 dark:text-slate-400">
                                        Project Value
                                      </p>
                                      <p className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                                        {formatCurrency(project.fixedAmount)}
                                      </p>
                                    </div>
                                    <div>
                                      <p className="text-[12.5px] text-slate-500 dark:text-slate-400">
                                        Hours Tracked
                                      </p>
                                      <p className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                                        {formatDecimalHours(loggedSeconds)}
                                      </p>
                                    </div>
                                    <div className="text-right">
                                      <p className="text-[12.5px] text-slate-500 dark:text-slate-400">
                                        Effective Rate
                                      </p>
                                      <p className="font-mono tabular-nums font-semibold text-emerald-600 dark:text-emerald-400 mt-0.5">
                                        {loggedHours > 0
                                          ? `${formatCurrency(project.fixedAmount / loggedHours, 2)}/h`
                                          : '—'}
                                      </p>
                                    </div>
                                  </>
                                ) : (
                                  <>
                                    <div>
                                      <p className="text-[12.5px] text-slate-500 dark:text-slate-400">
                                        Hourly Rate
                                      </p>
                                      <p className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                                        {project.hourlyRate > 0
                                          ? `${formatCurrency(project.hourlyRate)}/h`
                                          : 'Non-billable'}
                                      </p>
                                    </div>
                                    <div>
                                      <p className="text-[12.5px] text-slate-500 dark:text-slate-400">
                                        Hours Tracked
                                      </p>
                                      <p className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                                        {formatDecimalHours(loggedSeconds)}
                                      </p>
                                    </div>
                                    <div className="text-right">
                                      <p className="text-[12.5px] text-slate-500 dark:text-slate-400">
                                        Total Value
                                      </p>
                                      <p className="font-mono tabular-nums font-semibold text-emerald-600 dark:text-emerald-400 mt-0.5">
                                        {formatCurrency(loggedHours * project.hourlyRate, 2)}
                                      </p>
                                    </div>
                                  </>
                                )}
                              </div>

                              {/* Right: Project Row Actions */}
                              <div
                                className="flex items-center justify-end gap-1 shrink-0 pl-5 lg:pl-2 lg:border-l border-slate-100 dark:border-slate-800"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <button
                                  type="button"
                                  onClick={() => openEditProjectModal(project)}
                                  aria-label={`Edit ${project.name}`}
                                  className="p-1.5 text-slate-400 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void toggleProjectStatus(
                                      project.id,
                                      project.status === 'active' ? 'archived' : 'active'
                                    )
                                  }
                                  aria-label={
                                    project.status === 'active'
                                      ? `Archive ${project.name}`
                                      : `Restore ${project.name}`
                                  }
                                  className="p-1.5 text-slate-400 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md"
                                >
                                  {project.status === 'active' ? (
                                    <Archive className="w-3.5 h-3.5" />
                                  ) : (
                                    <RotateCcw className="w-3.5 h-3.5" />
                                  )}
                                </button>
                                {confirmDeleteProjectId === project.id ? (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      void deleteProject(project.id);
                                      if (selectedProjectFilter === project.id) {
                                        setSelectedProjectFilter('all');
                                      }
                                      setConfirmDeleteProjectId(null);
                                    }}
                                    className="px-2 py-1 text-sm font-medium text-white bg-red-600 hover:bg-red-700 rounded-md whitespace-nowrap"
                                  >
                                    Delete
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteProjectId(project.id)}
                                    aria-label={`Delete ${project.name}`}
                                    className="p-1.5 text-slate-400 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50 rounded-md"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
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

        {/* Archived Projects Folder (collapsed by default, opens on click) */}
        {archivedProjects.length > 0 && (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <button
              type="button"
              onClick={() => setArchivedFolderOpen((open) => !open)}
              aria-expanded={archivedFolderOpen}
              className="w-full px-5 py-4 flex items-center justify-between gap-3 bg-slate-50/70 dark:bg-slate-800/40 hover:bg-slate-100/70 dark:hover:bg-slate-800/70 transition-colors text-left"
            >
              <span className="flex items-center gap-2.5 min-w-0">
                {archivedFolderOpen ? (
                  <FolderOpen className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                ) : (
                  <Folder className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                )}
                <span className="text-sm font-semibold text-slate-900 dark:text-[#F1F5F9]">
                  Archived Projects
                </span>
              </span>
              <span className="flex items-center gap-2 text-[12.5px] font-mono tabular-nums text-slate-500 dark:text-[#94A3B8] shrink-0">
                <span>
                  {archivedProjects.length} {archivedProjects.length === 1 ? 'project' : 'projects'}
                </span>
                {archivedFolderOpen ? (
                  <ChevronDown className="w-4 h-4" />
                ) : (
                  <ChevronRight className="w-4 h-4" />
                )}
              </span>
            </button>

            {archivedFolderOpen && (
              <div className="divide-y divide-slate-100 dark:divide-slate-800/80 border-t border-slate-200 dark:border-slate-800">
                {archivedProjects.map((project) => {
                  const loggedSeconds = secondsByProject.get(project.id) ?? 0;
                  const isSelected = selectedProjectFilter === project.id;
                  const categoryId = projectClientCategoryMap.get(project.id) || '__unassigned__';

                  return (
                    <div
                      key={project.id}
                      onClick={() => handleSelectProjectRow(project.id, categoryId)}
                      className={`px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 cursor-pointer transition-colors ${
                        isSelected
                          ? 'bg-blue-50/70 dark:bg-blue-950/35'
                          : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <span
                          className="w-2.5 h-2.5 rounded-[2px] shrink-0 opacity-75"
                          style={{ backgroundColor: project.color }}
                          aria-hidden="true"
                        />
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-slate-800 dark:text-[#F1F5F9] truncate">
                            {project.name}
                          </p>
                          <p className="text-[12.5px] text-slate-500 dark:text-[#94A3B8] truncate">
                            {project.client || 'Personal'} · {formatDecimalHours(loggedSeconds)} logged
                          </p>
                        </div>
                      </div>

                      <div
                        className="flex items-center gap-2 shrink-0"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          onClick={() => void toggleProjectStatus(project.id, 'active')}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium text-slate-700 dark:text-[#CBD5E1] hover:text-slate-900 dark:hover:text-[#F1F5F9] border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Restore</span>
                        </button>
                        {confirmDeleteProjectId === project.id ? (
                          <button
                            type="button"
                            onClick={() => {
                              void deleteProject(project.id);
                              if (selectedProjectFilter === project.id) {
                                setSelectedProjectFilter('all');
                              }
                              setConfirmDeleteProjectId(null);
                            }}
                            className="px-3 py-1.5 text-sm font-medium text-white bg-red-600 hover:bg-red-700 rounded-lg whitespace-nowrap"
                          >
                            Delete
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteProjectId(project.id)}
                            aria-label={`Delete ${project.name}`}
                            className="p-2 text-slate-500 dark:text-[#94A3B8] hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50 rounded-lg"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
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
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Work Tasks
              {selectedClientName && (
                <span className="text-slate-400 dark:text-slate-400 font-normal">
                  {' '}
                  / {selectedClientName}
                </span>
              )}
              {selectedProjectName && (
                <span className="text-slate-400 dark:text-slate-400 font-normal">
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
                className="text-sm font-medium text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 whitespace-nowrap"
              >
                Show All Clients
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
              {(['all', 'todo', 'in_progress', 'done'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`px-2.5 py-1 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                    statusFilter === st
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {st === 'all' ? 'All' : STATUS_LABELS[st]}
                </button>
              ))}
            </div>

            <select
              aria-label="Filter tasks by priority"
              value={priorityFilter}
              onChange={(e) => setPriorityFilter(e.target.value as 'all' | TaskPriority)}
              className="min-h-[34px] px-2.5 py-1 text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg"
            >
              <option value="all">All Priorities</option>
              <option value="high">High Priority</option>
              <option value="medium">Medium Priority</option>
              <option value="low">Low Priority</option>
            </select>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 dark:text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={taskSearch}
                onChange={(e) => setTaskSearch(e.target.value)}
                placeholder="Search tasks..."
                className="min-h-[34px] pl-8 pr-3 py-1 text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400 border border-slate-300 dark:border-slate-700 rounded-lg w-40"
              />
            </div>

            <button
              type="button"
              disabled={activeProjects.length === 0}
              onClick={openNewTaskModal}
              className="min-h-[34px] inline-flex items-center gap-1.5 px-3.5 py-1.5 text-sm font-medium text-white dark:text-slate-900 bg-slate-900 dark:bg-slate-100 hover:bg-slate-800 dark:hover:bg-white disabled:opacity-40 rounded-lg transition-colors whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Task
            </button>
          </div>
        </div>

        {/* Inline quick-add task bar */}
        {activeProjects.length > 0 && (
          <form
            onSubmit={(e) => void handleQuickAddTask(e)}
            className="px-6 py-3 bg-slate-50/70 dark:bg-slate-800/40 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5"
          >
            <input
              type="text"
              maxLength={FIELD_LIMITS.TASK_TITLE_MAX}
              value={quickTaskTitle}
              onChange={(e) => setQuickTaskTitle(e.target.value)}
              placeholder="Quick add a task title and press Enter..."
              className="flex-1 min-h-[36px] px-3 py-1.5 text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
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
                className="min-h-[36px] px-3 py-1.5 text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg max-w-[220px]"
              >
                {(scopedActiveProjects.length > 0 ? scopedActiveProjects : activeProjects).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.client ? `${p.client} · ` : ''}
                    {p.name}
                  </option>
                ))}
              </select>
            )}
            <button
              type="submit"
              className="min-h-[36px] px-4 py-1.5 text-sm font-medium text-slate-700 dark:text-slate-100 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 rounded-lg transition-colors whitespace-nowrap"
            >
              Quick Add
            </button>
          </form>
        )}

        {/* Task rows */}
        {filteredTasks.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500 dark:text-[#94A3B8]">
            {activeProjects.length === 0
              ? 'Create your first project above to start adding tasks.'
              : 'No tasks match your current filters.'}
          </div>
        ) : (() => {
          const splitCompletedFolder = statusFilter === 'all';
          const mainTasks = splitCompletedFolder
            ? filteredTasks.filter((t) => t.status !== 'done')
            : filteredTasks;
          const folderCompletedTasks = splitCompletedFolder
            ? filteredTasks.filter((t) => t.status === 'done')
            : [];

          const renderTaskRow = (task: Task) => {
            const project = projectMap.get(task.projectId);
            const trackedSeconds = secondsByTask.get(task.id) ?? 0;
            const isRunning = activeTimer?.taskId === task.id;

            return (
              <div
                key={task.id}
                className="px-6 py-4 flex flex-col md:flex-row md:items-center justify-between gap-3 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
              >
                <div className="flex items-start gap-3 min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() =>
                      void setTaskStatus(task.id, task.status === 'done' ? 'todo' : 'done')
                    }
                    aria-label={`Toggle completion for ${task.title}`}
                    className="mt-0.5 text-slate-400 dark:text-[#94A3B8] hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors shrink-0"
                  >
                    {task.status === 'done' ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <Circle className="w-4 h-4" />
                    )}
                  </button>

                  <div className="min-w-0 flex-1">
                    <p
                      className={`text-sm font-medium leading-[1.55] ${
                        task.status === 'done'
                          ? 'line-through text-slate-500 dark:text-[#94A3B8]'
                          : 'text-slate-900 dark:text-[#F1F5F9]'
                      }`}
                    >
                      {task.title}
                    </p>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12.5px] text-slate-500 dark:text-[#94A3B8] mt-1">
                      <span className="inline-flex items-center gap-1.5 text-slate-700 dark:text-[#CBD5E1] font-medium">
                        <span
                          className="w-2 h-2 rounded-[2px] shrink-0"
                          style={{ backgroundColor: project?.color ?? '#64748B' }}
                          aria-hidden="true"
                        />
                        {project?.client ? `${project.client} / ` : ''}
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
                        {PRIORITY_LABELS[task.priority]} priority
                      </span>
                      {task.dueDate && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">Due {formatShortDate(task.dueDate)}</span>
                        </>
                      )}
                      {task.notes && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="truncate max-w-[260px] text-slate-500 dark:text-[#94A3B8]">
                            {task.notes}
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap sm:flex-nowrap items-center justify-between md:justify-end gap-3 shrink-0 pl-7 md:pl-0">
                  <div className="inline-flex items-center gap-1.5 text-[12.5px] font-mono tabular-nums text-slate-600 dark:text-[#CBD5E1]">
                    <Clock className="w-3.5 h-3.5 text-slate-400 dark:text-[#94A3B8]" />
                    <span>{formatHoursMinutes(trackedSeconds)}</span>
                    {task.estimatedMinutes > 0 && (
                      <span className="text-slate-500 dark:text-[#94A3B8]">
                        / {formatMinutesAsDuration(task.estimatedMinutes)}
                      </span>
                    )}
                  </div>

                  <select
                    aria-label={`Status for ${task.title}`}
                    value={task.status}
                    onChange={(e) =>
                      void setTaskStatus(task.id, e.target.value as TaskStatus)
                    }
                    className="min-h-[34px] px-2.5 py-1 text-sm bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-md text-slate-700 dark:text-[#F1F5F9]"
                  >
                    <option value="todo">To Do</option>
                    <option value="in_progress">In Progress</option>
                    <option value="done">Done</option>
                  </select>

                  <button
                    type="button"
                    onClick={() => onStartTaskTimer(task)}
                    disabled={isRunning}
                    className={`min-h-[34px] inline-flex items-center gap-1.5 px-3 py-1 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                      isRunning
                        ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-400'
                        : 'text-slate-700 dark:text-[#CBD5E1] hover:text-blue-700 dark:hover:text-blue-400 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700'
                    }`}
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                    {isRunning ? 'Tracking' : 'Track'}
                  </button>

                  <button
                    type="button"
                    onClick={() => openEditTaskModal(task)}
                    aria-label={`Edit ${task.title}`}
                    className="p-1.5 text-slate-500 dark:text-[#94A3B8] hover:text-slate-900 dark:hover:text-[#F1F5F9] hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>

                  {confirmDeleteTaskId === task.id ? (
                    <button
                      type="button"
                      onClick={() => {
                        void deleteTask(task.id);
                        setConfirmDeleteTaskId(null);
                      }}
                      className="px-2.5 py-1 text-sm font-medium text-white bg-red-600 hover:bg-red-700 rounded-md whitespace-nowrap"
                    >
                      Delete
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteTaskId(task.id)}
                      aria-label={`Delete ${task.title}`}
                      className="p-1.5 text-slate-500 dark:text-[#94A3B8] hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50 rounded-md"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          };

          return (
            <div>
              {mainTasks.length > 0 && (
                <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {mainTasks.map(renderTaskRow)}
                </div>
              )}

              {folderCompletedTasks.length > 0 && (
                <div className={mainTasks.length > 0 ? 'border-t border-slate-200 dark:border-slate-800' : ''}>
                  <button
                    type="button"
                    onClick={() => setCompletedFolderOpen((open) => !open)}
                    aria-expanded={completedFolderOpen}
                    className="w-full px-6 py-3.5 flex items-center justify-between gap-3 bg-slate-50/70 dark:bg-slate-800/40 hover:bg-slate-100/70 dark:hover:bg-slate-800/70 transition-colors text-left"
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      {completedFolderOpen ? (
                        <FolderOpen className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      ) : (
                        <Folder className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      )}
                      <span className="text-sm font-semibold text-slate-900 dark:text-[#F1F5F9]">
                        Completed
                      </span>
                    </span>
                    <span className="flex items-center gap-2 text-[12.5px] font-mono tabular-nums text-slate-500 dark:text-[#94A3B8] shrink-0">
                      <span>{folderCompletedTasks.length}</span>
                      {completedFolderOpen ? (
                        <ChevronDown className="w-4 h-4" />
                      ) : (
                        <ChevronRight className="w-4 h-4" />
                      )}
                    </span>
                  </button>

                  {completedFolderOpen && (
                    <div className="divide-y divide-slate-100 dark:divide-slate-800/80 border-t border-slate-200/70 dark:border-slate-800">
                      {folderCompletedTasks.map(renderTaskRow)}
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 dark:bg-black/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="project-modal-title"
        >
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h2 id="project-modal-title" className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {editingProject ? 'Edit Project' : 'New Project'}
              </h2>
              <button
                type="button"
                onClick={() => setProjectModalOpen(false)}
                className="p-1.5 text-slate-400 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-100 rounded-lg"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveProject(e)} className="p-6 space-y-4">
              <div>
                <label htmlFor="proj-client-select" className="block text-[12.5px] font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Client Category
                </label>
                <select
                  id="proj-client-select"
                  value={pClientId}
                  onChange={(e) => setPClientId(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                >
                  {clients.map((c) => (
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
                    className="mt-2 w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                    required
                  />
                )}
              </div>

              <div>
                <label htmlFor="proj-name" className="block text-[12.5px] font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Project Name
                </label>
                <input
                  id="proj-name"
                  type="text"
                  maxLength={FIELD_LIMITS.PROJECT_NAME_MAX}
                  value={pName}
                  onChange={(e) => setPName(e.target.value)}
                  placeholder="e.g. Core Platform v3"
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                  required
                />
              </div>

              <div>
                <span className="block text-[12.5px] font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Job Billing Type
                </span>
                <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setPBillingType('fixed')}
                    className={`py-2 text-sm font-medium rounded-md transition-colors ${
                      pBillingType === 'fixed'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Project Basis (Fixed Value)
                  </button>
                  <button
                    type="button"
                    onClick={() => setPBillingType('hourly')}
                    className={`py-2 text-sm font-medium rounded-md transition-colors ${
                      pBillingType === 'hourly'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Hourly Basis
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                {pBillingType === 'fixed' ? (
                  <div>
                    <label htmlFor="proj-fixed" className="block text-[12.5px] font-medium text-slate-700 dark:text-slate-300 mb-1.5">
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
                      className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg"
                    />
                  </div>
                ) : (
                  <div>
                    <label htmlFor="proj-rate" className="block text-[12.5px] font-medium text-slate-700 dark:text-slate-300 mb-1.5">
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
                      className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg"
                    />
                  </div>
                )}

                <div>
                  <label htmlFor="proj-budget" className="block text-[12.5px] font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Hour Budget (Optional)
                  </label>
                  <input
                    id="proj-budget"
                    type="number"
                    min={0}
                    max={FIELD_LIMITS.MAX_BUDGET_HOURS}
                    value={pBudget}
                    onChange={(e) => setPBudget(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="proj-deadline" className="block text-[12.5px] font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Deadline (Optional)
                </label>
                <input
                  id="proj-deadline"
                  type="date"
                  value={pDeadline}
                  onChange={(e) => setPDeadline(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg"
                />
              </div>

              <div>
                <span className="block text-[12.5px] font-medium text-slate-700 dark:text-slate-300 mb-2">
                  Project Swatch Color
                </span>
                <div className="flex items-center gap-2.5">
                  {PROJECT_PALETTE.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      onClick={() => setPColor(hex)}
                      aria-label={`Select color ${hex}`}
                      className={`w-7 h-7 rounded-md transition-transform ${
                        pColor === hex
                          ? 'ring-2 ring-offset-2 ring-slate-900 dark:ring-slate-100 dark:ring-offset-slate-900 scale-105'
                          : ''
                      }`}
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                </div>
              </div>

              <div className="pt-4 border-t border-slate-100 dark:border-slate-800 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setProjectModalOpen(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingProject}
                  className="px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg whitespace-nowrap"
                >
                  {savingProject ? 'Saving...' : editingProject ? 'Update Project' : 'Create Project'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Task Create / Edit Modal */}
      {taskModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 dark:bg-black/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="task-modal-title"
        >
          <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h2 id="task-modal-title" className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {editingTask ? 'Edit Task' : 'New Work Task'}
              </h2>
              <button
                type="button"
                onClick={() => setTaskModalOpen(false)}
                className="p-1.5 text-slate-400 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-100 rounded-lg"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveTask(e)} className="p-6 space-y-4">
              <div>
                <label htmlFor="task-title" className="block text-[12.5px] font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Task Title
                </label>
                <input
                  id="task-title"
                  type="text"
                  maxLength={FIELD_LIMITS.TASK_TITLE_MAX}
                  value={tTitle}
                  onChange={(e) => setTTitle(e.target.value)}
                  placeholder="e.g. Finalize Q4 metrics query optimization"
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400 border border-slate-300 dark:border-slate-700 rounded-lg"
                  required
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="task-project" className="block text-[12.5px] font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Project
                  </label>
                  <select
                    id="task-project"
                    value={tProjectId}
                    onChange={(e) => setTProjectId(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg"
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
                  <label htmlFor="task-status" className="block text-[12.5px] font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Status
                  </label>
                  <select
                    id="task-status"
                    value={tStatus}
                    onChange={(e) => setTStatus(e.target.value as TaskStatus)}
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg"
                  >
                    <option value="todo">To Do</option>
                    <option value="in_progress">In Progress</option>
                    <option value="done">Done</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label htmlFor="task-priority" className="block text-[12.5px] font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Priority
                  </label>
                  <select
                    id="task-priority"
                    value={tPriority}
                    onChange={(e) => setTPriority(e.target.value as TaskPriority)}
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg"
                  >
                    <option value="high">High</option>
                    <option value="medium">Medium</option>
                    <option value="low">Low</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="task-est" className="block text-[12.5px] font-medium text-slate-700 dark:text-slate-300 mb-1.5">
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
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg"
                  />
                </div>

                <div>
                  <label htmlFor="task-due" className="block text-[12.5px] font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Due Date
                  </label>
                  <input
                    id="task-due"
                    type="date"
                    value={tDueDate}
                    onChange={(e) => setTDueDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="task-notes" className="block text-[12.5px] font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Notes (Optional)
                </label>
                <textarea
                  id="task-notes"
                  rows={3}
                  maxLength={FIELD_LIMITS.TASK_NOTES_MAX}
                  value={tNotes}
                  onChange={(e) => setTNotes(e.target.value)}
                  placeholder="Scope details, acceptance criteria, or links..."
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400 border border-slate-300 dark:border-slate-700 rounded-lg resize-none"
                />
              </div>

              <div className="pt-4 border-t border-slate-100 dark:border-slate-800 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setTaskModalOpen(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingTask}
                  className="px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg whitespace-nowrap"
                >
                  {savingTask ? 'Saving...' : editingTask ? 'Update Task' : 'Create Task'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
