import { useEffect, useMemo, useState } from 'react';
import { Bell, Menu, X } from 'lucide-react';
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
import { formatTimerClock } from './lib/formatters';
import type { Task, TimeEntry, WorkspaceTab } from './types/models';

function WorkspaceShell() {
  const {
    projects,
    activeTimer,
    elapsedSeconds,
    activeReminder,
    dismissReminder,
    startTimer,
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

  // Keep selectedProjectId valid if a project is created or deleted (allow viewing archived projects)
  useEffect(() => {
    if (projects.length === 0) {
      if (selectedProjectId !== 'all') setSelectedProjectId('all');
      return;
    }
    const exists = projects.some((p) => p.id === selectedProjectId);
    if (!exists) {
      setSelectedProjectId(activeProjects[0]?.id || projects[0].id);
    }
  }, [projects, activeProjects, selectedProjectId]);

  const selectedProject = useMemo(
    () =>
      selectedProjectId === 'all'
        ? activeProjects[0] || projects[0] || null
        : projects.find((p) => p.id === selectedProjectId) || null,
    [projects, activeProjects, selectedProjectId]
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

  return (
    <div className="min-h-screen flex bg-white text-slate-900 dark:bg-[#0B0D12] dark:text-slate-100 transition-colors">
      <Sidebar
        activeTab={activeTab}
        selectedProjectId={selectedProjectId}
        onSelectTab={setActiveTab}
        onSelectProject={setSelectedProjectId}
        onOpenSettings={() => setSettingsOpen(true)}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="flex-1 flex flex-col min-w-0">
        {/* Minimal Mobile-Only Top Bar (Desktop stays completely distraction-free) */}
        <header className="lg:hidden h-14 px-4 border-b border-slate-200/80 dark:border-white/[0.07] bg-white dark:bg-[#0B0D12] flex items-center justify-between gap-3 shrink-0 no-print">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="p-1.5 -ml-1.5 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 rounded-md"
              aria-label="Open navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <span className="text-sm font-semibold tracking-tight text-slate-900 dark:text-slate-100 truncate">
              {activeTab === 'focus' && selectedProject
                ? selectedProject.name
                : 'Cadence'}
            </span>
          </div>

          {activeTimer && (
            <button
              type="button"
              onClick={() => setActiveTab('focus')}
              className="font-mono tabular-nums text-xs font-medium text-blue-600 dark:text-blue-400"
            >
              {formatTimerClock(elapsedSeconds)}
            </button>
          )}
        </header>

        {/* Main Viewport */}
        <main className="flex-1 min-w-0">
          {activeTab === 'focus' && (
            <FocusWorkspaceView
              selectedProjectId={selectedProjectId}
              onSelectProject={setSelectedProjectId}
              onOpenManualEntry={handleOpenManualEntry}
              onOpenPopoutOverlay={() => setPopoutTriggerNonce((n) => n + 1)}
              isPopoutOpen={isPopoutOpen}
            />
          )}

          {activeTab !== 'focus' && (
            <div className="max-w-[1160px] w-full mx-auto px-5 sm:px-8 lg:px-10 py-6 lg:py-10 pb-24">
              {activeTab === 'overview' && (
                <OverviewView
                  onNavigate={setActiveTab}
                  onOpenManualEntry={handleOpenManualEntry}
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
            </div>
          )}
        </main>
      </div>

      {/* Always-on-top compact floating overlay timer */}
      <FloatingTimerOverlay
        onOpenWatchView={() => setActiveTab('focus')}
        popoutTriggerNonce={popoutTriggerNonce}
        onPopoutStateChange={setIsPopoutOpen}
      />

      {activeReminder && (
        <div
          role="status"
          aria-live="polite"
          className="fixed top-4 right-4 z-50 w-72 bg-white dark:bg-[#141720] border border-slate-200 dark:border-white/[0.1] rounded-xl px-4 py-3 shadow-lg flex items-start gap-3 no-print"
        >
          <Bell className="w-4 h-4 text-blue-600 dark:text-blue-400 mt-0.5 shrink-0" />
          <div className="flex-1 min-w-0">
            <p className="text-[13px] font-semibold text-slate-900 dark:text-slate-100">
              {activeReminder.title}
            </p>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 truncate">
              {activeReminder.subtitle}
            </p>
          </div>
          <button
            type="button"
            onClick={dismissReminder}
            aria-label="Dismiss reminder"
            className="p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <OfflineIndicator />

      <ManualEntryModal
        open={manualModalOpen}
        editingEntry={editingEntry}
        defaultProjectId={selectedProject?.id}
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
