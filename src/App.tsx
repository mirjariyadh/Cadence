import { useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  Bell,
  Clock,
  LayoutDashboard,
  Mail,
  Menu,
  Mic,
  Wallet,
  Watch,
  X,
} from 'lucide-react';
import { EmailReplyView } from './components/EmailReplyView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FinanceView } from './components/FinanceView';
import { FloatingTimerOverlay } from './components/FloatingTimerOverlay';
import { FocusWorkspaceView } from './components/FocusWorkspaceView';
import { ManualEntryModal } from './components/ManualEntryModal';
import { MeetingMinutesView } from './components/MeetingMinutesView';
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
import {
  FINANCE_SETTINGS_UPDATED_EVENT,
  getStoredGmailImapSettings,
  runGmailBankEmailSync,
} from './lib/financeService';
import { getStoredGeminiApiKey } from './lib/geminiEmailService';
import type { Task, TimeEntry, WorkspaceTab } from './types/models';

const TOP_WORKSPACE_TABS: Array<{
  id: WorkspaceTab;
  label: string;
  icon: typeof Watch;
}> = [
  { id: 'focus', label: 'Focus Watch', icon: Watch },
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'timer', label: 'Time Logs', icon: Clock },
  { id: 'reports', label: 'Reports', icon: BarChart3 },
  { id: 'email', label: 'Email Reply', icon: Mail },
  { id: 'meetings', label: 'Meeting Minutes', icon: Mic },
  { id: 'finance', label: 'Finance', icon: Wallet },
];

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
  const [selectedProjectId, setSelectedProjectId] = useState<string | 'all'>('all');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [manualModalOpen, setManualModalOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<TimeEntry | null>(null);
  const [popoutTriggerNonce, setPopoutTriggerNonce] = useState(0);
  const [isPopoutOpen, setIsPopoutOpen] = useState(false);

  // Preserve 'all' explicitly; only fall back to 'all' if a specific selected project was deleted
  useEffect(() => {
    if (selectedProjectId === 'all') return;
    if (!projects.some((p) => p.id === selectedProjectId)) {
      setSelectedProjectId('all');
    }
  }, [projects, selectedProjectId]);

  // Optional 15-minute background Gmail IMAP bank email auto-sync (Electron desktop only)
  useEffect(() => {
    if (!window.cadenceDesktop?.syncGmailBankEmails) return;

    let timerId: number | null = null;

    const triggerIfEnabled = () => {
      const imap = getStoredGmailImapSettings();
      if (!imap.autoSyncEnabled || !imap.email || !imap.appPassword) return;
      if (!getStoredGeminiApiKey()) return;
      void runGmailBankEmailSync().catch(() => {
        // Silent background sync — errors surface on manual sync in Finance tab
      });
    };

    const schedule = () => {
      if (timerId !== null) {
        window.clearInterval(timerId);
        timerId = null;
      }
      const imap = getStoredGmailImapSettings();
      if (imap.autoSyncEnabled && imap.email && imap.appPassword) {
        timerId = window.setInterval(triggerIfEnabled, 15 * 60 * 1000);
      }
    };

    schedule();
    window.addEventListener(FINANCE_SETTINGS_UPDATED_EVENT, schedule);
    window.addEventListener('cadence:email-settings-updated', schedule);

    return () => {
      if (timerId !== null) window.clearInterval(timerId);
      window.removeEventListener(FINANCE_SETTINGS_UPDATED_EVENT, schedule);
      window.removeEventListener('cadence:email-settings-updated', schedule);
    };
  }, []);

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
      billable: task.billable !== false,
      mode: 'stopwatch',
    });
    setActiveTab('focus');
  };

  return (
    <div className="min-h-screen flex bg-white text-slate-900 dark:bg-[#0B0D12] dark:text-slate-100 transition-colors">
      <Sidebar
        selectedProjectId={selectedProjectId}
        onSelectTab={setActiveTab}
        onSelectProject={setSelectedProjectId}
        onOpenSettings={() => setSettingsOpen(true)}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Workspace Horizontal Navigation Tabs */}
        <header className="sticky top-0 z-30 h-[52px] px-4 sm:px-6 lg:px-8 border-b border-slate-200/80 dark:border-white/[0.07] bg-white/95 dark:bg-[#0B0D12]/95 backdrop-blur-sm flex items-center justify-between gap-4 shrink-0 no-print">
          <div className="flex items-center gap-2 sm:gap-4 min-w-0 h-full overflow-x-auto no-scrollbar">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 -ml-1 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 rounded-md shrink-0"
              aria-label="Open navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>

            <nav
              className="flex items-center gap-1 sm:gap-2 h-full"
              aria-label="Workspace sections"
            >
              {TOP_WORKSPACE_TABS.map((tab) => {
                const Icon = tab.icon;
                const isActive = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    aria-current={isActive ? 'page' : undefined}
                    className={`relative h-full inline-flex items-center gap-2 px-2.5 sm:px-3 text-[13px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                      isActive
                        ? 'text-slate-900 dark:text-slate-100'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    <Icon
                      className={`w-3.5 h-3.5 shrink-0 ${
                        isActive
                          ? 'text-blue-600 dark:text-blue-400'
                          : 'text-slate-400 dark:text-slate-500'
                      }`}
                    />
                    <span>{tab.label}</span>
                    {isActive && (
                      <span
                        className="absolute bottom-0 left-2 right-2 h-[2px] bg-blue-600 dark:bg-blue-400 rounded-full"
                        aria-hidden="true"
                      />
                    )}
                  </button>
                );
              })}
            </nav>
          </div>

          {/* Right Context Indicator: Selected Project or All Projects + Live Timer */}
          <div className="hidden sm:flex items-center gap-3 shrink-0 text-xs">
            <div className="flex items-center gap-2 text-slate-500 dark:text-slate-400 max-w-[240px]">
              {selectedProject ? (
                <>
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: selectedProject.color }}
                    aria-hidden="true"
                  />
                  <span className="truncate font-medium text-slate-700 dark:text-slate-200">
                    {selectedProject.name}
                  </span>
                </>
              ) : (
                <span className="truncate font-medium text-slate-600 dark:text-slate-300">
                  All Projects
                </span>
              )}
            </div>

            {activeTimer && activeTab !== 'focus' && (
              <button
                type="button"
                onClick={() => setActiveTab('focus')}
                className="inline-flex items-center gap-1.5 font-mono tabular-nums text-xs font-medium text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300"
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    activeTimer.isPaused ? 'bg-amber-500' : 'bg-red-500 animate-pulse'
                  }`}
                  aria-hidden="true"
                />
                {formatTimerClock(elapsedSeconds)}
              </button>
            )}
          </div>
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
            <div className="max-w-[1160px] w-full mx-auto px-5 sm:px-8 lg:px-10 py-6 lg:py-8 pb-24">
              {activeTab === 'overview' && (
                <OverviewView
                  selectedProjectId={selectedProjectId}
                  onNavigate={setActiveTab}
                  onOpenManualEntry={handleOpenManualEntry}
                  onStartTaskTimer={(task) => void handleStartTaskTimer(task)}
                />
              )}
              {activeTab === 'timer' && (
                <TimerLogsView
                  selectedProjectId={selectedProjectId}
                  onOpenManualEntry={handleOpenManualEntry}
                />
              )}
              {activeTab === 'projects' && (
                <ProjectsTasksView
                  onStartTaskTimer={(task) => void handleStartTaskTimer(task)}
                />
              )}
              {activeTab === 'reports' && (
                <WeeklyReportView selectedProjectId={selectedProjectId} />
              )}
              {activeTab === 'email' && (
                <EmailReplyView
                  selectedProjectId={selectedProjectId}
                  onOpenSettings={() => setSettingsOpen(true)}
                />
              )}
              {activeTab === 'meetings' && (
                <MeetingMinutesView
                  selectedProjectId={selectedProjectId}
                  onOpenSettings={() => setSettingsOpen(true)}
                />
              )}
              {activeTab === 'finance' && (
                <FinanceView onOpenSettings={() => setSettingsOpen(true)} />
              )}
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
          className="fixed top-16 right-4 z-50 w-72 bg-white dark:bg-[#141720] border border-slate-200 dark:border-white/[0.1] rounded-xl px-4 py-3 shadow-lg flex items-start gap-3 no-print"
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
