import { useEffect, useMemo, useState } from 'react';
import { Menu, Play, Plus, Square } from 'lucide-react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FloatingTimerOverlay } from './components/FloatingTimerOverlay';
import { FocusWorkspaceView } from './components/FocusWorkspaceView';
import { ManualEntryModal } from './components/ManualEntryModal';
import { OverviewView } from './components/OverviewView';
import { OfflineIndicator } from './components/PWAInstallButton';
import { ProjectsTasksView } from './components/ProjectsTasksView';
import { SettingsModal } from './components/SettingsModal';
import { Sidebar } from './components/Sidebar';
import { TimerLogsView } from './components/TimerLogsView';
import { WeeklyReportView } from './components/WeeklyReportView';
import { ThemeProvider } from './context/ThemeContext';
import { useWorkspace, WorkspaceProvider } from './context/WorkspaceContext';
import { formatTimerClock, toDateKey } from './lib/formatters';
import type { Task, TimeEntry, WorkspaceTab } from './types/models';

const TAB_TITLES: Record<WorkspaceTab, string> = {
  focus: 'Focus Watch',
  overview: 'Overview',
  timer: 'Time Logs',
  projects: 'Clients & Projects',
  reports: 'Weekly Report',
};

function WorkspaceShell() {
  const {
    projects,
    tasks,
    activeTimer,
    elapsedSeconds,
    startTimer,
    stopAndSaveTimer,
  } = useWorkspace();

  const [activeTab, setActiveTab] = useState<WorkspaceTab>('focus');
  const [selectedProjectId, setSelectedProjectId] = useState<string | 'all'>(() => {
    const firstActive = projects.find((p) => p.status === 'active');
    return firstActive ? firstActive.id : 'all';
  });
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [manualModalOpen, setManualModalOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<TimeEntry | null>(null);
  const [popoutTriggerNonce, setPopoutTriggerNonce] = useState(0);
  const [isPopoutOpen, setIsPopoutOpen] = useState(false);

  const activeProjects = useMemo(
    () => projects.filter((p) => p.status === 'active'),
    [projects]
  );

  // Keep selectedProjectId valid if a project is created, archived, or deleted
  useEffect(() => {
    if (selectedProjectId === 'all') return;
    const exists = activeProjects.some((p) => p.id === selectedProjectId);
    if (!exists) {
      setSelectedProjectId(activeProjects[0]?.id || 'all');
    }
  }, [activeProjects, selectedProjectId]);

  const selectedProject = useMemo(
    () =>
      selectedProjectId === 'all'
        ? null
        : projects.find((p) => p.id === selectedProjectId) || null,
    [projects, selectedProjectId]
  );

  const handleOpenManualEntry = (entry: TimeEntry | null = null) => {
    setEditingEntry(entry);
    setManualModalOpen(true);
  };

  const handleStartTaskTimer = async (task: Task) => {
    setSelectedProjectId(task.projectId);
    await startTimer({
      projectId: task.projectId,
      taskId: task.id,
      description: task.title,
      workType: 'deep_work',
      billable: true,
      mode: 'stopwatch',
    });
    setActiveTab('focus');
  };

  const handleQuickStartProject = async (projectId: string) => {
    const project = projects.find((p) => p.id === projectId);
    const todayKey = toDateKey(new Date());
    const nextTask =
      tasks.find(
        (t) => t.projectId === projectId && t.dueDate === todayKey && t.status !== 'done'
      ) || tasks.find((t) => t.projectId === projectId && t.status !== 'done');

    await startTimer({
      projectId,
      taskId: nextTask?.id || '',
      description: nextTask?.title || `${project?.name || 'Project'} focus session`,
      workType: 'deep_work',
      billable: true,
      mode: 'stopwatch',
    });
  };

  const handleHeaderPrimaryTimer = async () => {
    if (activeTimer) {
      await stopAndSaveTimer();
    } else {
      const targetProjectId =
        (selectedProjectId !== 'all' ? selectedProjectId : '') ||
        activeProjects[0]?.id ||
        '';
      if (targetProjectId) {
        await handleQuickStartProject(targetProjectId);
      } else {
        await startTimer({
          projectId: '',
          taskId: '',
          description: 'Focused working session',
          workType: 'deep_work',
          billable: true,
          mode: 'stopwatch',
        });
      }
    }
  };

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100 transition-colors">
      <Sidebar
        activeTab={activeTab}
        selectedProjectId={selectedProjectId}
        onSelectTab={setActiveTab}
        onSelectProject={setSelectedProjectId}
        onQuickStartProject={(projectId) => void handleQuickStartProject(projectId)}
        onOpenSettings={() => setSettingsOpen(true)}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="flex-1 flex flex-col min-w-0">
        {/* Clean Minimalist Top Contextual Header */}
        <header className="h-16 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4 shrink-0 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 -ml-2 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 rounded-lg"
              aria-label="Open navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              {activeTab === 'focus' && selectedProject ? (
                <>
                  <span className="text-slate-400 dark:text-slate-500 hidden sm:inline whitespace-nowrap">
                    {selectedProject.client || 'Personal'}
                  </span>
                  <span
                    className="text-slate-300 dark:text-slate-700 hidden sm:inline"
                    aria-hidden="true"
                  >
                    /
                  </span>
                  <h1 className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {selectedProject.name}
                  </h1>
                </>
              ) : (
                <h1 className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {TAB_TITLES[activeTab]}
                </h1>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {projects.length > 0 && (
              <button
                type="button"
                onClick={() => handleOpenManualEntry(null)}
                className="hidden sm:inline-flex min-h-[38px] items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                Log Hours
              </button>
            )}

            <button
              type="button"
              onClick={() => void handleHeaderPrimaryTimer()}
              className={`min-h-[38px] inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                activeTimer
                  ? 'bg-red-600 hover:bg-red-700'
                  : 'bg-blue-600 hover:bg-blue-700'
              }`}
            >
              {activeTimer ? (
                <>
                  <Square className="w-3 h-3 fill-current" />
                  <span className="font-mono tabular-nums">
                    {formatTimerClock(elapsedSeconds)}
                  </span>
                  <span>Stop</span>
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>Start Project</span>
                </>
              )}
            </button>
          </div>
        </header>

        {/* Main Scrollable Viewport */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1280px] w-full mx-auto pb-24">
          {activeTab === 'focus' && (
            <FocusWorkspaceView
              selectedProjectId={selectedProjectId}
              onSelectProject={setSelectedProjectId}
              onOpenManualEntry={() => handleOpenManualEntry(null)}
              onOpenPopoutOverlay={() => setPopoutTriggerNonce((n) => n + 1)}
              isPopoutOpen={isPopoutOpen}
            />
          )}
          {activeTab === 'overview' && (
            <OverviewView
              onNavigate={setActiveTab}
              onOpenManualEntry={() => handleOpenManualEntry(null)}
              onStartTaskTimer={(task) => void handleStartTaskTimer(task)}
            />
          )}
          {activeTab === 'timer' && (
            <TimerLogsView onOpenManualEntry={handleOpenManualEntry} />
          )}
          {activeTab === 'projects' && (
            <ProjectsTasksView
              onStartTaskTimer={(task) => void handleStartTaskTimer(task)}
            />
          )}
          {activeTab === 'reports' && <WeeklyReportView />}
        </main>
      </div>

      {/* Always-on-top compact floating overlay timer */}
      <FloatingTimerOverlay
        onOpenWatchView={() => setActiveTab('focus')}
        popoutTriggerNonce={popoutTriggerNonce}
        onPopoutStateChange={setIsPopoutOpen}
      />

      <OfflineIndicator />

      <ManualEntryModal
        open={manualModalOpen}
        editingEntry={editingEntry}
        onClose={() => {
          setManualModalOpen(false);
          setEditingEntry(null);
        }}
      />

      <SettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <WorkspaceProvider>
          <WorkspaceShell />
        </WorkspaceProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}
