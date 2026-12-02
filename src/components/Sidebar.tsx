import { useMemo, useState } from 'react';
import {
  BarChart3,
  Briefcase,
  ChevronDown,
  ChevronRight,
  Clock,
  FolderKanban,
  Layers,
  LayoutDashboard,
  Moon,
  Pause,
  Play,
  Plus,
  Settings,
  Sun,
  Watch,
  X,
} from 'lucide-react';
import { useTheme } from '../context/ThemeContext';
import { useWorkspace } from '../context/WorkspaceContext';
import { formatCurrency, formatDecimalHours, toDateKey } from '../lib/formatters';
import {
  FIELD_LIMITS,
  PROJECT_PALETTE,
  type BillingType,
  type WorkspaceTab,
} from '../types/models';
import { PWAInstallButton } from './PWAInstallButton';

interface SidebarProps {
  activeTab: WorkspaceTab;
  selectedProjectId: string | 'all';
  onSelectTab: (tab: WorkspaceTab) => void;
  onSelectProject: (projectId: string | 'all') => void;
  onQuickStartProject: (projectId: string) => void;
  onOpenSettings: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

const VIEW_ITEMS: Array<{ id: WorkspaceTab; label: string; icon: typeof Watch }> = [
  { id: 'focus', label: 'Focus Watch', icon: Watch },
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'timer', label: 'Time Logs', icon: Clock },
  { id: 'projects', label: 'Clients & Projects', icon: FolderKanban },
  { id: 'reports', label: 'Weekly Report', icon: BarChart3 },
];

export function Sidebar({
  activeTab,
  selectedProjectId,
  onSelectTab,
  onSelectProject,
  onQuickStartProject,
  onOpenSettings,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const { isDark, toggleTheme } = useTheme();
  const {
    settings,
    clients,
    projects,
    tasks,
    timeEntries,
    activeTimer,
    elapsedSeconds,
    pauseTimer,
    resumeTimer,
    createClient,
    createProject,
  } = useWorkspace();

  // Client creation inline state
  const [addingClient, setAddingClient] = useState(false);
  const [newClientName, setNewClientName] = useState('');

  // Collapsed client IDs
  const [collapsedClients, setCollapsedClients] = useState<Record<string, boolean>>({});

  // Project creation inline under a specific client
  const [addingProjectForClientId, setAddingProjectForClientId] = useState<string | null>(null);
  const [newProjName, setNewProjName] = useState('');
  const [newProjColorIndex, setNewProjColorIndex] = useState(0);
  const [newProjBillingType, setNewProjBillingType] = useState<BillingType>('fixed');
  const [newProjAmount, setNewProjAmount] = useState('1500');

  const todayKey = toDateKey(new Date());

  const activeProjects = useMemo(
    () => projects.filter((p) => p.status === 'active'),
    [projects]
  );

  // Lifetime tracked seconds & today's seconds per project
  const stats = useMemo(() => {
    const lifetimeRecorded = new Map<string, number>();
    const todayRecorded = new Map<string, number>();
    const todayPlanned = new Map<string, number>();

    for (const entry of timeEntries) {
      lifetimeRecorded.set(
        entry.projectId,
        (lifetimeRecorded.get(entry.projectId) || 0) + entry.durationSeconds
      );
      if (entry.dateKey === todayKey) {
        todayRecorded.set(
          entry.projectId,
          (todayRecorded.get(entry.projectId) || 0) + entry.durationSeconds
        );
      }
    }

    if (activeTimer?.projectId) {
      lifetimeRecorded.set(
        activeTimer.projectId,
        (lifetimeRecorded.get(activeTimer.projectId) || 0) + elapsedSeconds
      );
      todayRecorded.set(
        activeTimer.projectId,
        (todayRecorded.get(activeTimer.projectId) || 0) + elapsedSeconds
      );
    }

    for (const task of tasks) {
      if (task.dueDate !== todayKey) continue;
      todayPlanned.set(
        task.projectId,
        (todayPlanned.get(task.projectId) || 0) + (task.estimatedMinutes || 0) * 60
      );
    }

    let totalTodayRecorded = 0;
    let totalTodayPlanned = 0;
    for (const p of activeProjects) {
      totalTodayRecorded += todayRecorded.get(p.id) || 0;
      totalTodayPlanned += todayPlanned.get(p.id) || 0;
    }

    return {
      lifetimeRecorded,
      todayRecorded,
      todayPlanned,
      totalTodayRecorded,
      totalTodayPlanned,
    };
  }, [activeProjects, timeEntries, tasks, todayKey, activeTimer, elapsedSeconds]);

  // Group active projects under Clients
  const clientGroups = useMemo(() => {
    const byClientId = new Map<string, typeof activeProjects>();
    for (const c of clients) {
      byClientId.set(c.id, []);
    }

    const unassigned: typeof activeProjects = [];
    for (const proj of activeProjects) {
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

    const groups = clients.map((client) => ({
      id: client.id,
      name: client.name,
      projects: byClientId.get(client.id) || [],
    }));

    if (unassigned.length > 0) {
      groups.push({
        id: '__unassigned__',
        name: 'Other',
        projects: unassigned,
      });
    }

    return groups;
  }, [clients, activeProjects]);

  const toggleClientCollapse = (clientId: string) => {
    setCollapsedClients((prev) => ({ ...prev, [clientId]: !prev[clientId] }));
  };

  const handleQuickCreateClient = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newClientName.trim();
    if (!cleaned) return;
    const clientId = await createClient(cleaned);
    setNewClientName('');
    setAddingClient(false);
    // Open inline project creator under the newly added client so the user can add a project immediately
    setCollapsedClients((prev) => ({ ...prev, [clientId]: false }));
    setAddingProjectForClientId(clientId);
    setNewProjBillingType('fixed');
    setNewProjAmount('1500');
  };

  const openInlineProjectCreator = (clientId: string) => {
    setCollapsedClients((prev) => ({ ...prev, [clientId]: false }));
    if (addingProjectForClientId === clientId) {
      setAddingProjectForClientId(null);
      return;
    }
    setAddingProjectForClientId(clientId);
    setNewProjName('');
    setNewProjBillingType('fixed');
    setNewProjAmount('1500');
  };

  const handleQuickCreateProject = async (
    e: React.FormEvent,
    clientId: string,
    clientName: string
  ) => {
    e.preventDefault();
    const cleaned = newProjName.trim();
    if (!cleaned) return;
    const color = PROJECT_PALETTE[newProjColorIndex % PROJECT_PALETTE.length];
    const parsedAmount = Math.max(0, parseFloat(newProjAmount) || 0);

    const id = await createProject({
      name: cleaned,
      client: clientName,
      clientId: clientId === '__unassigned__' ? undefined : clientId,
      color,
      billingType: newProjBillingType,
      hourlyRate: newProjBillingType === 'hourly' ? parsedAmount : 0,
      fixedAmount: newProjBillingType === 'fixed' ? parsedAmount : 0,
      budgetHours: 0,
    });

    setNewProjName('');
    setNewProjColorIndex((i) => (i + 1) % PROJECT_PALETTE.length);
    setAddingProjectForClientId(null);
    onSelectProject(id);
    onSelectTab('focus');
    onCloseMobile();
  };

  const content = (
    <div className="flex flex-col h-full bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 w-[272px]">
      {/* Brand Header */}
      <div className="h-16 px-5 flex items-center justify-between border-b border-slate-200 dark:border-slate-800 shrink-0">
        <button
          type="button"
          onClick={() => {
            onSelectTab('focus');
            onCloseMobile();
          }}
          className="text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0"
        >
          Cadence
        </button>
        <button
          type="button"
          onClick={onCloseMobile}
          className="lg:hidden p-2 -mr-2 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 rounded-lg"
          aria-label="Close navigation menu"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Scrollable Left Rail: Clients -> Projects Tree, Then Workspace Views */}
      <div className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
        {/* Clients & Nested Projects */}
        <div>
          <div className="px-2.5 mb-2 flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              Clients
            </span>
            <button
              type="button"
              onClick={() => setAddingClient((v) => !v)}
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[11px] font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              aria-label="Add new client"
              title="New Client"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Client</span>
            </button>
          </div>

          {/* Inline New Client Creator */}
          {addingClient && (
            <form
              onSubmit={(e) => void handleQuickCreateClient(e)}
              className="mb-2.5 p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 space-y-2"
            >
              <input
                type="text"
                autoFocus
                maxLength={FIELD_LIMITS.PROJECT_CLIENT_MAX}
                value={newClientName}
                onChange={(e) => setNewClientName(e.target.value)}
                placeholder="Client name (e.g., Acme Corp)..."
                className="w-full text-xs bg-transparent text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none"
              />
              <div className="flex items-center justify-end gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setAddingClient(false);
                    setNewClientName('');
                  }}
                  className="px-2 py-1 text-[11px] font-medium text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!newClientName.trim()}
                  className="px-2.5 py-1 text-[11px] font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-40 rounded-md"
                >
                  Add Client
                </button>
              </div>
            </form>
          )}

          {/* All Projects Today Quick Filter */}
          {activeProjects.length > 0 && (
            <button
              type="button"
              onClick={() => {
                onSelectProject('all');
                onSelectTab('focus');
                onCloseMobile();
              }}
              className={`w-full min-h-[34px] flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors mb-2 ${
                activeTab === 'focus' && selectedProjectId === 'all'
                  ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <span className="inline-flex items-center gap-2 min-w-0">
                <Layers className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 shrink-0" />
                <span className="truncate">All Today</span>
              </span>
              <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                {formatDecimalHours(stats.totalTodayRecorded, 1)}
                {stats.totalTodayPlanned > 0
                  ? `/${formatDecimalHours(stats.totalTodayPlanned, 1)}`
                  : ''}
              </span>
            </button>
          )}

          {/* Client Tree */}
          {clientGroups.length === 0 ? (
            <p className="px-2.5 py-2 text-xs text-slate-400 dark:text-slate-500">
              Click + Client to organize your projects by client.
            </p>
          ) : (
            <div className="space-y-2.5">
              {clientGroups.map((group) => {
                const isCollapsed = Boolean(collapsedClients[group.id]);
                const isAddingProjectHere = addingProjectForClientId === group.id;

                return (
                  <div key={group.id} className="space-y-0.5">
                    {/* Client Row Header */}
                    <div className="group flex items-center justify-between gap-1 px-1.5 py-1 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors">
                      <button
                        type="button"
                        onClick={() => toggleClientCollapse(group.id)}
                        className="flex-1 min-w-0 flex items-center gap-1.5 text-left"
                      >
                        {isCollapsed ? (
                          <ChevronRight className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 shrink-0" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 shrink-0" />
                        )}
                        <Briefcase className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 shrink-0" />
                        <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 truncate">
                          {group.name}
                        </span>
                        <span className="text-[11px] font-mono tabular-nums text-slate-400 dark:text-slate-500 shrink-0">
                          {group.projects.length}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => openInlineProjectCreator(group.id)}
                        className="w-6 h-6 inline-flex items-center justify-center rounded-md text-slate-400 dark:text-slate-500 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/50 transition-colors shrink-0"
                        aria-label={`Add project under ${group.name}`}
                        title={`Add project under ${group.name}`}
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {/* Inline New Project Creator Under This Client */}
                    {isAddingProjectHere && (
                      <form
                        onSubmit={(e) =>
                          void handleQuickCreateProject(e, group.id, group.name)
                        }
                        className="ml-3 mr-1 my-1.5 p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 space-y-2.5"
                      >
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              setNewProjColorIndex(
                                (i) => (i + 1) % PROJECT_PALETTE.length
                              )
                            }
                            className="w-4 h-4 rounded-full shrink-0 ring-2 ring-slate-200 dark:ring-slate-700"
                            style={{
                              backgroundColor:
                                PROJECT_PALETTE[
                                  newProjColorIndex % PROJECT_PALETTE.length
                                ],
                            }}
                            aria-label="Cycle project color"
                            title="Change color"
                          />
                          <input
                            type="text"
                            autoFocus
                            maxLength={FIELD_LIMITS.PROJECT_NAME_MAX}
                            value={newProjName}
                            onChange={(e) => setNewProjName(e.target.value)}
                            placeholder="Project name..."
                            className="flex-1 min-w-0 text-xs bg-transparent text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none"
                          />
                        </div>

                        {/* Project Basis vs Hourly Basis Segmented Toggle */}
                        <div className="grid grid-cols-2 gap-1 p-0.5 bg-slate-200/70 dark:bg-slate-800 rounded-md">
                          <button
                            type="button"
                            onClick={() => {
                              setNewProjBillingType('fixed');
                              if (!newProjAmount || newProjAmount === String(settings.defaultHourlyRate)) {
                                setNewProjAmount('1500');
                              }
                            }}
                            className={`py-1 text-[11px] font-medium rounded transition-colors ${
                              newProjBillingType === 'fixed'
                                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                                : 'text-slate-600 dark:text-slate-400'
                            }`}
                          >
                            Project Basis
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setNewProjBillingType('hourly');
                              if (!newProjAmount || newProjAmount === '1500') {
                                setNewProjAmount(String(settings.defaultHourlyRate));
                              }
                            }}
                            className={`py-1 text-[11px] font-medium rounded transition-colors ${
                              newProjBillingType === 'hourly'
                                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                                : 'text-slate-600 dark:text-slate-400'
                            }`}
                          >
                            Hourly Basis
                          </button>
                        </div>

                        <div className="flex items-center justify-between gap-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md px-2 py-1">
                          <span className="text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                            {newProjBillingType === 'fixed' ? 'Total Value ($)' : 'Rate ($/hr)'}
                          </span>
                          <input
                            type="number"
                            min="0"
                            step="any"
                            value={newProjAmount}
                            onChange={(e) => setNewProjAmount(e.target.value)}
                            className="w-20 text-right font-mono tabular-nums text-xs font-medium bg-transparent text-slate-900 dark:text-slate-100 focus:outline-none"
                          />
                        </div>

                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setAddingProjectForClientId(null)}
                            className="px-2 py-1 text-[11px] font-medium text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
                          >
                            Cancel
                          </button>
                          <button
                            type="submit"
                            disabled={!newProjName.trim()}
                            className="px-2.5 py-1 text-[11px] font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-40 rounded-md"
                          >
                            Add Project
                          </button>
                        </div>
                      </form>
                    )}

                    {/* Nested Projects under this Client */}
                    {!isCollapsed && (
                      <ul className="pl-3 space-y-0.5 border-l border-slate-100 dark:border-slate-800/80 ml-3">
                        {group.projects.length === 0 ? (
                          <li className="px-2.5 py-1.5 text-[11px] text-slate-400 dark:text-slate-500">
                            No projects yet
                          </li>
                        ) : (
                          group.projects.map((project) => {
                            const isSelected =
                              activeTab === 'focus' &&
                              selectedProjectId === project.id;
                            const isProjectActiveTimer =
                              activeTimer?.projectId === project.id;
                            const isProjectRecording =
                              isProjectActiveTimer && !activeTimer?.isPaused;
                            const totalSecs =
                              stats.lifetimeRecorded.get(project.id) || 0;
                            const billingCue =
                              project.billingType === 'fixed'
                                ? `${formatCurrency(project.fixedAmount)} fixed`
                                : `${formatCurrency(project.hourlyRate)}/h`;

                            return (
                              <li
                                key={project.id}
                                className={`group/proj flex items-center gap-1 rounded-lg transition-colors ${
                                  isSelected
                                    ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-100'
                                }`}
                              >
                                <button
                                  type="button"
                                  onClick={() => {
                                    onSelectProject(project.id);
                                    onSelectTab('focus');
                                    onCloseMobile();
                                  }}
                                  className="flex-1 min-w-0 flex items-center justify-between gap-2 pl-2 pr-1 py-1.5 text-left"
                                >
                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-2 min-w-0">
                                      <span
                                        className="w-2 h-2 rounded-full shrink-0"
                                        style={{ backgroundColor: project.color }}
                                        aria-hidden="true"
                                      />
                                      <span className="text-[13px] font-medium truncate">
                                        {project.name}
                                      </span>
                                    </div>
                                    <div className="mt-0.5 pl-4 flex items-center gap-1.5 text-[11px] font-mono tabular-nums text-slate-400 dark:text-slate-500">
                                      <span
                                        className={
                                          isProjectRecording
                                            ? 'text-red-600 dark:text-red-400 font-semibold'
                                            : ''
                                        }
                                      >
                                        {formatDecimalHours(totalSecs, 1)}
                                      </span>
                                      <span aria-hidden="true">·</span>
                                      <span className="truncate">{billingCue}</span>
                                    </div>
                                  </div>
                                </button>

                                {/* 1-click Start / Pause Project */}
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    if (isProjectActiveTimer) {
                                      if (activeTimer?.isPaused) {
                                        void resumeTimer();
                                      } else {
                                        void pauseTimer();
                                      }
                                    } else {
                                      onSelectProject(project.id);
                                      onQuickStartProject(project.id);
                                    }
                                  }}
                                  className={`mr-1.5 w-6 h-6 inline-flex items-center justify-center rounded-md transition-all shrink-0 ${
                                    isProjectRecording
                                      ? 'bg-red-600 text-white opacity-100'
                                      : isProjectActiveTimer
                                      ? 'bg-amber-500 text-white opacity-100'
                                      : 'text-slate-400 dark:text-slate-500 hover:bg-blue-600 hover:text-white opacity-100 sm:opacity-0 sm:group-hover/proj:opacity-100'
                                  }`}
                                  aria-label={
                                    isProjectRecording
                                      ? `Pause ${project.name}`
                                      : `Start ${project.name}`
                                  }
                                  title={
                                    isProjectRecording
                                      ? 'Pause recording'
                                      : isProjectActiveTimer
                                      ? 'Resume recording'
                                      : `Start ${project.name}`
                                  }
                                >
                                  {isProjectRecording ? (
                                    <Pause className="w-3 h-3" />
                                  ) : (
                                    <Play className="w-3 h-3 fill-current" />
                                  )}
                                </button>
                              </li>
                            );
                          })
                        )}
                      </ul>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Workspace Views */}
        <div className="pt-4 border-t border-slate-100 dark:border-slate-800/80">
          <p className="px-2.5 mb-2 text-xs font-semibold text-slate-500 dark:text-slate-400">
            Workspace
          </p>
          <nav className="space-y-0.5" aria-label="Workspace views">
            {VIEW_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    onSelectTab(item.id);
                    onCloseMobile();
                  }}
                  className={`w-full min-h-[36px] flex items-center gap-2.5 px-2.5 py-1.5 text-[13px] font-medium rounded-lg transition-colors whitespace-nowrap ${
                    isActive
                      ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  <Icon
                    className={`w-4 h-4 shrink-0 ${
                      isActive
                        ? 'text-blue-600 dark:text-blue-400'
                        : 'text-slate-400 dark:text-slate-500'
                    }`}
                  />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>
      </div>

      {/* Footer: Install App + Theme Toggle + Settings */}
      <div className="p-3 border-t border-slate-200 dark:border-slate-800 space-y-1 shrink-0">
        <PWAInstallButton onActionComplete={onCloseMobile} />

        <button
          type="button"
          onClick={toggleTheme}
          className="w-full min-h-[36px] flex items-center gap-2.5 px-2.5 py-1.5 text-[13px] font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-100 rounded-lg transition-colors whitespace-nowrap"
          aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
        >
          {isDark ? (
            <Sun className="w-4 h-4 text-amber-400 shrink-0" />
          ) : (
            <Moon className="w-4 h-4 text-slate-400 shrink-0" />
          )}
          <span>{isDark ? 'Light Mode' : 'Dark Mode'}</span>
        </button>

        <button
          type="button"
          onClick={() => {
            onOpenSettings();
            onCloseMobile();
          }}
          className="w-full min-h-[36px] flex items-center gap-2.5 px-2.5 py-1.5 text-[13px] font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-100 rounded-lg transition-colors whitespace-nowrap"
        >
          <Settings className="w-4 h-4 text-slate-400 dark:text-slate-500 shrink-0" />
          <span>Targets &amp; Backup</span>
        </button>

        <div className="px-2.5 pt-1.5">
          <p className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate">
            {settings.displayName}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
            {settings.dailyTargetHours}h/day · {settings.weeklyTargetHours}h/week goal
          </p>
        </div>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block shrink-0 no-print">{content}</aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex no-print">
          <div
            className="fixed inset-0 bg-slate-900/40 dark:bg-black/60"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative z-10 flex h-full">{content}</div>
        </div>
      )}
    </>
  );
}
