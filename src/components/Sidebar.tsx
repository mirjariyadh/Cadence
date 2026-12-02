import { useMemo, useState } from 'react';
import {
  BarChart3,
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
import { formatDecimalHours, toDateKey } from '../lib/formatters';
import {
  FIELD_LIMITS,
  PROJECT_PALETTE,
  type WorkspaceTab,
} from '../types/models';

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
  { id: 'projects', label: 'All Projects', icon: FolderKanban },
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
    projects,
    tasks,
    timeEntries,
    activeTimer,
    elapsedSeconds,
    pauseTimer,
    resumeTimer,
    createProject,
  } = useWorkspace();

  const [addingProject, setAddingProject] = useState(false);
  const [newProjName, setNewProjName] = useState('');
  const [newProjColorIndex, setNewProjColorIndex] = useState(0);

  const todayKey = toDateKey(new Date());

  const activeProjects = useMemo(
    () => projects.filter((p) => p.status === 'active'),
    [projects]
  );

  // Today's recorded & planned seconds per project
  const projectTodayStats = useMemo(() => {
    const recorded = new Map<string, number>();
    const planned = new Map<string, number>();

    for (const entry of timeEntries) {
      if (entry.dateKey !== todayKey) continue;
      recorded.set(entry.projectId, (recorded.get(entry.projectId) || 0) + entry.durationSeconds);
    }

    if (activeTimer?.projectId) {
      recorded.set(
        activeTimer.projectId,
        (recorded.get(activeTimer.projectId) || 0) + elapsedSeconds
      );
    }

    for (const task of tasks) {
      if (task.dueDate !== todayKey) continue;
      planned.set(
        task.projectId,
        (planned.get(task.projectId) || 0) + (task.estimatedMinutes || 0) * 60
      );
    }

    let totalRecorded = 0;
    let totalPlanned = 0;
    for (const p of activeProjects) {
      totalRecorded += recorded.get(p.id) || 0;
      totalPlanned += planned.get(p.id) || 0;
    }

    return { recorded, planned, totalRecorded, totalPlanned };
  }, [activeProjects, timeEntries, tasks, todayKey, activeTimer, elapsedSeconds]);

  const handleQuickCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newProjName.trim();
    if (!cleaned) return;
    const color = PROJECT_PALETTE[newProjColorIndex % PROJECT_PALETTE.length];
    const id = await createProject({
      name: cleaned,
      client: 'Personal',
      color,
      hourlyRate: settings.defaultHourlyRate,
      budgetHours: 40,
    });
    setNewProjName('');
    setNewProjColorIndex((i) => (i + 1) % PROJECT_PALETTE.length);
    setAddingProject(false);
    onSelectProject(id);
    onSelectTab('focus');
    onCloseMobile();
  };

  const content = (
    <div className="flex flex-col h-full bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 w-[264px]">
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

      {/* Scrollable Rail: Projects First, Then Views */}
      <div className="flex-1 overflow-y-auto px-3 py-4 space-y-6">
        {/* Left-Side Projects List */}
        <div>
          <div className="px-2.5 mb-2 flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              Projects
            </span>
            <button
              type="button"
              onClick={() => setAddingProject((v) => !v)}
              className="w-6 h-6 inline-flex items-center justify-center rounded-md text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              aria-label="Add new project"
              title="New Project"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Inline Minimalist Project Creator */}
          {addingProject && (
            <form
              onSubmit={(e) => void handleQuickCreateProject(e)}
              className="mb-2 p-2 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 space-y-2"
            >
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setNewProjColorIndex((i) => (i + 1) % PROJECT_PALETTE.length)
                  }
                  className="w-4 h-4 rounded-full shrink-0 ring-2 ring-slate-200 dark:ring-slate-700"
                  style={{
                    backgroundColor:
                      PROJECT_PALETTE[newProjColorIndex % PROJECT_PALETTE.length],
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
              <div className="flex items-center justify-end gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setAddingProject(false);
                    setNewProjName('');
                  }}
                  className="px-2 py-1 text-[11px] font-medium text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!newProjName.trim()}
                  className="px-2.5 py-1 text-[11px] font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-40 rounded-md"
                >
                  Add
                </button>
              </div>
            </form>
          )}

          {/* All Projects Today Row */}
          {activeProjects.length > 0 && (
            <button
              type="button"
              onClick={() => {
                onSelectProject('all');
                onSelectTab('focus');
                onCloseMobile();
              }}
              className={`w-full min-h-[36px] flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors mb-1 ${
                activeTab === 'focus' && selectedProjectId === 'all'
                  ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <span className="inline-flex items-center gap-2.5 min-w-0">
                <Layers className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 shrink-0" />
                <span className="truncate">Today · All</span>
              </span>
              <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                {formatDecimalHours(projectTodayStats.totalRecorded, 1)}
                {projectTodayStats.totalPlanned > 0
                  ? `/${formatDecimalHours(projectTodayStats.totalPlanned, 1)}`
                  : ''}
              </span>
            </button>
          )}

          {/* Individual Active Projects */}
          {activeProjects.length === 0 ? (
            <p className="px-2.5 py-2 text-xs text-slate-400 dark:text-slate-500">
              Click + to add your first project.
            </p>
          ) : (
            <ul className="space-y-0.5">
              {activeProjects.map((project) => {
                const isSelected =
                  activeTab === 'focus' && selectedProjectId === project.id;
                const isProjectActiveTimer = activeTimer?.projectId === project.id;
                const isProjectRecording =
                  isProjectActiveTimer && !activeTimer?.isPaused;
                const recSecs = projectTodayStats.recorded.get(project.id) || 0;
                const planSecs = projectTodayStats.planned.get(project.id) || 0;

                return (
                  <li
                    key={project.id}
                    className={`group flex items-center gap-1 rounded-lg transition-colors ${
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
                      className="flex-1 min-w-0 min-h-[38px] flex items-center justify-between gap-2 pl-2.5 pr-1 py-1.5 text-left"
                    >
                      <span className="inline-flex items-center gap-2.5 min-w-0">
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: project.color }}
                          aria-hidden="true"
                        />
                        <span className="text-[13px] font-medium truncate">
                          {project.name}
                        </span>
                      </span>

                      <span
                        className={`font-mono tabular-nums text-[11px] shrink-0 ${
                          isProjectRecording
                            ? 'text-red-600 dark:text-red-400 font-semibold'
                            : 'text-slate-400 dark:text-slate-500'
                        }`}
                      >
                        {recSecs > 0 || planSecs > 0
                          ? `${formatDecimalHours(recSecs, 1)}${
                              planSecs > 0
                                ? `/${formatDecimalHours(planSecs, 1)}`
                                : ''
                            }`
                          : '0h'}
                      </span>
                    </button>

                    {/* Direct 1-click Start / Pause Project Action */}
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
                          : 'text-slate-400 dark:text-slate-500 hover:bg-blue-600 hover:text-white opacity-100 sm:opacity-0 sm:group-hover:opacity-100'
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
              })}
            </ul>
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
                  className={`w-full min-h-[38px] flex items-center gap-2.5 px-2.5 py-1.5 text-[13px] font-medium rounded-lg transition-colors whitespace-nowrap ${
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

      {/* Footer: Theme Toggle + Settings */}
      <div className="p-3 border-t border-slate-200 dark:border-slate-800 space-y-1 shrink-0">
        <button
          type="button"
          onClick={toggleTheme}
          className="w-full min-h-[38px] flex items-center gap-2.5 px-2.5 py-1.5 text-[13px] font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-100 rounded-lg transition-colors whitespace-nowrap"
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
          className="w-full min-h-[38px] flex items-center gap-2.5 px-2.5 py-1.5 text-[13px] font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-100 rounded-lg transition-colors whitespace-nowrap"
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
