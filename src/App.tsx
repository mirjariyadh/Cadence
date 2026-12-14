import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  Bell,
  Clock,
  FolderKanban,
  Globe,
  LayoutDashboard,
  Mail,
  Menu,
  Mic,
  Monitor,
  MonitorOff,
  Sparkles,
  Wallet,
  Watch,
  X,
  Zap,
} from 'lucide-react';
import type { CreateEntityModalState } from './components/CreateClientProjectModal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FocusWorkspaceView } from './components/FocusWorkspaceView';
import { OfflineIndicator } from './components/PWAInstallButton';
import { Sidebar } from './components/Sidebar';
import { AgentInboxProvider, useAgentInbox } from './context/AgentInboxContext';

// Lazy-loaded workspace tabs (loaded on demand when the user navigates to them)
const OverviewView = lazy(() =>
  import('./components/OverviewView').then((m) => ({ default: m.OverviewView }))
);
const TimerLogsView = lazy(() =>
  import('./components/TimerLogsView').then((m) => ({ default: m.TimerLogsView }))
);
const ProjectsTasksView = lazy(() =>
  import('./components/ProjectsTasksView').then((m) => ({ default: m.ProjectsTasksView }))
);
const WeeklyReportView = lazy(() =>
  import('./components/WeeklyReportView').then((m) => ({ default: m.WeeklyReportView }))
);
const AiInsightsView = lazy(() =>
  import('./components/AiInsightsView').then((m) => ({ default: m.AiInsightsView }))
);
const EmailReplyView = lazy(() =>
  import('./components/EmailReplyView').then((m) => ({ default: m.EmailReplyView }))
);
const MeetingMinutesView = lazy(() =>
  import('./components/MeetingMinutesView').then((m) => ({ default: m.MeetingMinutesView }))
);
const FinanceView = lazy(() =>
  import('./components/FinanceView').then((m) => ({ default: m.FinanceView }))
);
const InboxBrowserHubModal = lazy(() =>
  import('./components/InboxBrowserHubModal').then((m) => ({ default: m.InboxBrowserHubModal }))
);

// Lazy-loaded modals & overlays (only downloaded and mounted when opened/active)
const FloatingTimerOverlay = lazy(() =>
  import('./components/FloatingTimerOverlay').then((m) => ({ default: m.FloatingTimerOverlay }))
);
const ManualEntryModal = lazy(() =>
  import('./components/ManualEntryModal').then((m) => ({ default: m.ManualEntryModal }))
);
const ItemDetailsModal = lazy(() =>
  import('./components/ItemDetailsModal').then((m) => ({ default: m.ItemDetailsModal }))
);
const CreateClientProjectModal = lazy(() =>
  import('./components/CreateClientProjectModal').then((m) => ({
    default: m.CreateClientProjectModal,
  }))
);
const DailyWrapUpModal = lazy(() =>
  import('./components/DailyWrapUpModal').then((m) => ({ default: m.DailyWrapUpModal }))
);
const SettingsModal = lazy(() =>
  import('./components/SettingsModal').then((m) => ({ default: m.SettingsModal }))
);

function ViewLoadingFallback() {
  return (
    <div className="space-y-4 py-6 animate-pulse">
      <div className="h-7 w-48 rounded-lg bg-slate-200/70 dark:bg-slate-800/70" />
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        <div className="h-24 rounded-xl bg-slate-200/60 dark:bg-slate-800/50" />
        <div className="h-24 rounded-xl bg-slate-200/60 dark:bg-slate-800/50" />
        <div className="h-24 rounded-xl bg-slate-200/60 dark:bg-slate-800/50" />
      </div>
      <div className="h-56 rounded-xl bg-slate-200/50 dark:bg-slate-800/40" />
    </div>
  );
}
import {
  MeetingRecorderProvider,
  useMeetingRecorder,
} from './context/MeetingRecorderContext';
import { ThemeProvider } from './context/ThemeContext';
import { useWorkspace, WorkspaceProvider } from './context/WorkspaceContext';
import { formatTimerClock } from './lib/formatters';
import { getClientLocalTimeInfo, resolveClientForProject } from './lib/productivityUtils';
import {
  AGENT_PLATFORM_MAP,
  type OpenInboxExtractedMessage,
} from './lib/agentInboxService';
import type {
  CheckInDraftRequest,
  InspectableEntity,
  Task,
  TimeEntry,
  WorkspaceTab,
} from './types/models';

const TOP_WORKSPACE_TABS: Array<{
  id: WorkspaceTab;
  label: string;
  icon: typeof Watch;
}> = [
  { id: 'focus', label: 'Focus Watch', icon: Watch },
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'timer', label: 'Time Logs', icon: Clock },
  { id: 'projects', label: 'Manage Projects', icon: FolderKanban },
  { id: 'reports', label: 'Reports', icon: BarChart3 },
  { id: 'insights', label: 'AI Insights', icon: Sparkles },
  { id: 'email', label: 'Email Reply', icon: Mail },
  { id: 'meetings', label: 'Meeting Minutes', icon: Mic },
  { id: 'finance', label: 'Finance', icon: Wallet },
];

function WorkspaceShell() {
  const {
    settings,
    clients,
    projects,
    activeTimer,
    elapsedSeconds,
    activeReminder,
    autoTrackerStatus,
    lastAutoSelectedProject,
    deviceId,
    livePowerTelemetry,
    dismissReminder,
    startTimer,
    toggleAutoDisplayTracking,
    loadHistoricalModularData,
  } = useWorkspace();

  const {
    isListening: isMeetingListening,
    stoppingAndSummarizing: isMeetingStopping,
    generatingMinutes: isMeetingGenerating,
    elapsedSeconds: meetingElapsedSeconds,
    autoStartedMeeting,
    detectedMeeting,
    setWorkspaceSelectedProjectId,
  } = useMeetingRecorder();

  const {
    hubOpen,
    readyReplyRequest,
    unreadAlertCount,
    activePopupAlert,
    openInboxHub,
    openAlertInInboxHub,
    closeInboxHub,
    dismissPopupAlert,
    triggerReadyReplyFromOpenMessage,
  } = useAgentInbox();

  const [activeTab, setActiveTab] = useState<WorkspaceTab>('focus');
  const [selectedProjectId, setSelectedProjectId] = useState<string | 'all'>('all');
  const [selectedClientId, setSelectedClientId] = useState<string | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [wrapUpOpen, setWrapUpOpen] = useState(false);
  const [manualModalOpen, setManualModalOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<TimeEntry | null>(null);
  const [inspectedItem, setInspectedItem] = useState<InspectableEntity | null>(null);
  const [createModal, setCreateModal] = useState<CreateEntityModalState>(null);
  const [popoutTriggerNonce, setPopoutTriggerNonce] = useState(0);
  const [isPopoutOpen, setIsPopoutOpen] = useState(false);
  const [checkInRequest, setCheckInRequest] = useState<CheckInDraftRequest | null>(null);
  const [clockTick, setClockTick] = useState(() => Date.now());

  // Tick every 30s so client local time in top header stays live
  useEffect(() => {
    const id = window.setInterval(() => setClockTick(Date.now()), 30000);
    return () => window.clearInterval(id);
  }, []);

  // Keep background MeetingRecorderContext aware of the sidebar's active project selection
  useEffect(() => {
    setWorkspaceSelectedProjectId(selectedProjectId);
  }, [selectedProjectId, setWorkspaceSelectedProjectId]);

  // Seamlessly load older historical monthly logs & AI history on demand when viewing reports/charts
  useEffect(() => {
    if (
      activeTab === 'reports' ||
      activeTab === 'overview' ||
      activeTab === 'timer' ||
      activeTab === 'insights' ||
      activeTab === 'meetings' ||
      activeTab === 'finance'
    ) {
      void loadHistoricalModularData();
    }
  }, [activeTab, loadHistoricalModularData]);

  // Preserve 'all' explicitly; only fall back to 'all' if a specific selected project was deleted
  useEffect(() => {
    if (selectedProjectId === 'all') return;
    if (!projects.some((p) => p.id === selectedProjectId)) {
      setSelectedProjectId('all');
    }
  }, [projects, selectedProjectId]);

  // Automatically select the matched project whenever Full-Display Auto-Tracking switches target
  useEffect(() => {
    if (!lastAutoSelectedProject?.projectId) return;
    const matchedProject = projects.find((p) => p.id === lastAutoSelectedProject.projectId);
    if (!matchedProject) return;
    setSelectedProjectId(matchedProject.id);
    setSelectedClientId(matchedProject.clientId || null);
  }, [lastAutoSelectedProject, projects]);

  // Ensure native Electron WebContentsView closes if another modal or mobile sidebar opens
  useEffect(() => {
    if (
      hubOpen &&
      (mobileMenuOpen ||
        settingsOpen ||
        wrapUpOpen ||
        manualModalOpen ||
        Boolean(inspectedItem) ||
        Boolean(createModal))
    ) {
      closeInboxHub();
    }
  }, [
    hubOpen,
    mobileMenuOpen,
    settingsOpen,
    wrapUpOpen,
    manualModalOpen,
    inspectedItem,
    createModal,
    closeInboxHub,
  ]);

  const selectedProject = useMemo(
    () =>
      selectedProjectId === 'all'
        ? null
        : projects.find((p) => p.id === selectedProjectId) || null,
    [projects, selectedProjectId]
  );

  // Resolve client for top-header Time-Zone & Business-Hours indicator
  const headerClient = useMemo(() => {
    if (selectedProject) {
      return resolveClientForProject(selectedProject, clients);
    }
    if (selectedClientId && selectedClientId !== '__unassigned__') {
      return clients.find((c) => c.id === selectedClientId) || null;
    }
    return null;
  }, [selectedProject, selectedClientId, clients]);

  const headerClientLocalTime = useMemo(
    () => getClientLocalTimeInfo(headerClient?.timeZone, new Date(clockTick)),
    [headerClient?.timeZone, clockTick]
  );

  const autoDisplayEnabled = settings.autoDisplayTrackingEnabled !== false;

  const autoStatusMeta = useMemo(() => {
    if (autoTrackerStatus.mode === 'idle_paused' || activeTimer?.autoPausedIdle) {
      return {
        dotClass: 'bg-amber-400',
        badgeClass:
          'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300',
        label: 'Auto-Paused · Idle',
        tooltip:
          'System idle for 60s+. Timer paused automatically (idle minute subtracted) and will resume on mouse or keyboard activity.',
      };
    }
    if (!autoDisplayEnabled || autoTrackerStatus.mode === 'off') {
      return {
        dotClass: 'bg-slate-400 dark:bg-slate-500',
        badgeClass:
          'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#141720] text-slate-600 dark:text-[#94A3B8]',
        label: 'Auto-Track: Off',
        tooltip: 'Full-display auto-tracking is off. Click the monitor toggle to enable.',
      };
    }

    // Show a clear live countdown during the 30-second switch buffer so the user sees the detected task change
    if (
      autoTrackerStatus.pendingProjectName &&
      autoTrackerStatus.pendingSwitchRemainingSec > 0
    ) {
      const currentDesc = autoTrackerStatus.projectName
        ? `Currently recording: ${autoTrackerStatus.projectName}${
            autoTrackerStatus.taskTitle ? ` › ${autoTrackerStatus.taskTitle}` : ''
          }\n`
        : '';
      const windowHint = autoTrackerStatus.matchedWindowTitle
        ? `Detected window: "${autoTrackerStatus.matchedWindowTitle}"`
        : '30-second switch buffer active';
      return {
        dotClass: 'bg-amber-400 animate-pulse',
        badgeClass:
          'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300',
        label: `Switching to ${autoTrackerStatus.pendingProjectName} in ${autoTrackerStatus.pendingSwitchRemainingSec}s...`,
        tooltip: `${currentDesc}${windowHint}`,
      };
    }

    if (autoTrackerStatus.mode === 'tracking_project') {
      const target = autoTrackerStatus.taskTitle
        ? `${autoTrackerStatus.projectName} › ${autoTrackerStatus.taskTitle}`
        : autoTrackerStatus.projectName;
      const matchHint = autoTrackerStatus.matchedWindowTitle
        ? `Matched window: "${autoTrackerStatus.matchedWindowTitle}"${
            autoTrackerStatus.matchedKeyword ? ` (keyword: ${autoTrackerStatus.matchedKeyword})` : ''
          }`
        : 'Tracking active matched project on display';
      return {
        dotClass: 'bg-emerald-500 animate-pulse',
        badgeClass:
          'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
        label: `Auto-Tracking: ${target}`,
        tooltip: matchHint,
      };
    }
    if (autoTrackerStatus.mode === 'tracking_misc') {
      const miscTarget = autoTrackerStatus.taskTitle
        ? `Misc › ${autoTrackerStatus.taskTitle}`
        : 'Misc';
      return {
        dotClass: 'bg-sky-500 animate-pulse',
        badgeClass: 'border-sky-500/35 bg-sky-500/10 text-sky-700 dark:text-sky-300',
        label: `Auto-Tracking: ${miscTarget}`,
        tooltip: autoTrackerStatus.taskTitle
          ? `No active project matched. Logging "${autoTrackerStatus.taskTitle}" under Misc (auto-completed & archived weekly).`
          : 'No active project or keyword detected on screen. Logging active PC time under Misc.',
      };
    }
    if (autoTrackerStatus.mode === 'manual') {
      return {
        dotClass: 'bg-blue-500',
        badgeClass: 'border-blue-500/35 bg-blue-500/10 text-blue-700 dark:text-blue-300',
        label: 'Manual Timer',
        tooltip:
          'Manual Focus Watch timer is paused. Resume or stop it for auto-display tracking.',
      };
    }
    return {
      dotClass: 'bg-blue-400',
      badgeClass:
        'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#141720] text-slate-600 dark:text-[#CBD5E1]',
      label: 'Auto-Track: Watching',
      tooltip:
        'Scanning visible display windows every 4 seconds (foreground priority, 30s switch buffer, 1m idle guard).',
    };
  }, [autoTrackerStatus, autoDisplayEnabled, activeTimer?.autoPausedIdle]);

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

  const handleDraftCheckIn = (req: Omit<CheckInDraftRequest, 'nonce'>) => {
    setSelectedProjectId(req.projectId);
    setCheckInRequest({
      ...req,
      nonce: Date.now(),
    });
    setActiveTab('email');
  };

  const applyMatchedWorkspaceSelection = (matched: {
    matchedProjectId?: string;
    matchedClientId?: string;
  }) => {
    if (matched.matchedProjectId && projects.some((p) => p.id === matched.matchedProjectId)) {
      setSelectedProjectId(matched.matchedProjectId);
      setSelectedClientId(matched.matchedClientId || null);
    } else if (matched.matchedClientId) {
      setSelectedClientId(matched.matchedClientId);
      const clientProject = projects.find(
        (p) => p.status === 'active' && !p.isSystemMisc && p.clientId === matched.matchedClientId
      );
      setSelectedProjectId(clientProject ? clientProject.id : 'all');
    } else {
      setSelectedProjectId('all');
    }
  };

  const handleReadyReplyFromOpenMessage = (extracted: OpenInboxExtractedMessage) => {
    triggerReadyReplyFromOpenMessage(extracted);
    applyMatchedWorkspaceSelection(extracted);
    setActiveTab('email');
  };

  const handleSelectWorkspaceTab = (tabId: WorkspaceTab) => {
    if (hubOpen) {
      closeInboxHub();
    }
    setActiveTab(tabId);
  };

  return (
    <div
      className={`${
        hubOpen ? 'h-screen overflow-hidden' : 'min-h-screen overflow-x-clip'
      } flex bg-white text-slate-900 dark:bg-[#0B0D12] dark:text-[#F1F5F9] transition-colors`}
    >
      <Sidebar
        selectedProjectId={selectedProjectId}
        selectedClientId={selectedClientId}
        onSelectClient={setSelectedClientId}
        onSelectProject={setSelectedProjectId}
        onOpenSettings={() => setSettingsOpen(true)}
        onInspectItem={setInspectedItem}
        onOpenAddClient={() => setCreateModal({ kind: 'client' })}
        onOpenAddProject={(clientId) => setCreateModal({ kind: 'project', clientId })}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="flex-1 flex flex-col min-w-0 min-h-0">
        {/* Top Workspace Navigation Tabs (full-width on mobile; single-line-first on desktop, wrapping onto a second line only if space runs out) + Right-Pinned Timer & Status */}
        <header className="sticky top-0 z-30 min-h-[52px] py-2 px-3 sm:px-6 lg:px-8 border-b border-slate-200/80 dark:border-white/[0.07] bg-white/95 dark:bg-[#0B0D12]/95 backdrop-blur-sm flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2 lg:gap-3 shrink-0 no-print">
          {/* Mobile Top Bar (Hamburger + Utility Controls) / Desktop Right Context Indicator */}
          <div className="flex items-center justify-between gap-2 w-full lg:w-auto lg:order-2 shrink-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 -ml-1 text-slate-600 dark:text-[#94A3B8] hover:text-slate-900 dark:hover:text-[#F1F5F9] rounded-md shrink-0"
              aria-label="Open navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>

            {/* Right Context Indicator: Always-Pinned Live Timer + Inbox Hub + Auto-Display Tracking Status */}
            <div className="flex flex-col items-end justify-center gap-1 min-w-0 shrink-0 text-[12.5px]">
              {/* Row 1: Inbox Hub + Meeting Indicator + Auto-Display Tracking */}
              <div className="flex items-center flex-wrap justify-end gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => (hubOpen ? closeInboxHub() : openInboxHub())}
                  aria-pressed={hubOpen}
                  title={
                    hubOpen
                      ? 'Close Inbox Browser Hub and return to workspace'
                      : unreadAlertCount > 0
                        ? `${unreadAlertCount} new message${unreadAlertCount === 1 ? '' : 's'} — click to open Inbox Hub`
                        : 'Open full-screen Inbox Browser Hub (Gmail, Zoho Mail, Fiverr, Upwork)'
                  }
                  className={`relative inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border text-[12.5px] font-medium transition-all whitespace-nowrap shrink-0 ${
                    hubOpen
                      ? 'border-blue-500/50 bg-blue-600 text-white hover:bg-blue-700'
                      : unreadAlertCount > 0
                        ? 'border-blue-500/70 bg-blue-600/12 dark:bg-blue-500/20 text-blue-700 dark:text-blue-200 hover:bg-blue-600/20 dark:hover:bg-blue-500/30 ring-2 ring-blue-500/35 shadow-[0_0_16px_rgba(59,130,246,0.5)]'
                        : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-[#141720] text-slate-700 dark:text-[#CBD5E1] hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-[#F1F5F9]'
                  }`}
                >
                  {unreadAlertCount > 0 && !hubOpen && (
                    <span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-blue-400 opacity-85" />
                      <span className="relative inline-flex rounded-full h-2 w-2 bg-blue-500 shadow-[0_0_8px_rgba(59,130,246,0.95)]" />
                    </span>
                  )}
                  <Globe
                    className={`w-3.5 h-3.5 shrink-0 ${
                      hubOpen
                        ? 'text-white'
                        : unreadAlertCount > 0
                          ? 'text-blue-600 dark:text-blue-300'
                          : 'text-slate-500 dark:text-slate-400'
                    }`}
                  />
                  <span>Inbox Hub</span>
                  {unreadAlertCount > 0 && (
                    <span className="px-1.5 py-0.2 rounded-full text-[11px] font-mono font-semibold tabular-nums bg-blue-600 text-white shadow-[0_0_10px_rgba(59,130,246,0.85)] animate-pulse">
                      {unreadAlertCount}
                    </span>
                  )}
                </button>
                {(isMeetingListening || isMeetingStopping || isMeetingGenerating) && (
                  <button
                    type="button"
                    onClick={() => handleSelectWorkspaceTab('meetings')}
                    title={
                      isMeetingListening
                        ? `${
                            (autoStartedMeeting || detectedMeeting)?.platformLabel || 'Meeting Minutes'
                          } live transcription active — click to open Meeting Minutes`
                        : 'Generating Meeting Minutes...'
                    }
                    className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border border-red-500/40 bg-red-500/10 text-[12.5px] font-medium text-red-700 dark:text-red-300 hover:bg-red-500/20 transition-colors whitespace-nowrap shrink-0"
                  >
                    <span
                      className="w-1.5 h-1.5 rounded-full bg-red-500 animate-pulse shrink-0"
                      aria-hidden="true"
                    />
                    <span>
                      {isMeetingListening
                        ? `${
                            (autoStartedMeeting || detectedMeeting)?.platform === 'teams'
                              ? 'Teams'
                              : (autoStartedMeeting || detectedMeeting)?.platform === 'zoom'
                                ? 'Zoom'
                                : (autoStartedMeeting || detectedMeeting)?.platform === 'meet'
                                  ? 'Meet'
                                  : 'Meeting'
                          } · ${formatTimerClock(meetingElapsedSeconds)}`
                        : 'Summarizing...'}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => handleSelectWorkspaceTab('focus')}
                  title={autoStatusMeta.tooltip}
                  className={`hidden sm:inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border text-[12.5px] font-medium tabular-nums max-w-[190px] sm:max-w-[240px] xl:max-w-[300px] transition-colors ${autoStatusMeta.badgeClass}`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${autoStatusMeta.dotClass}`}
                    aria-hidden="true"
                  />
                  <span className="truncate">{autoStatusMeta.label}</span>
                </button>

                <button
                  type="button"
                  onClick={() => void toggleAutoDisplayTracking()}
                  aria-pressed={autoDisplayEnabled}
                  title={
                    autoDisplayEnabled
                      ? 'Auto-Display Tracking is ON (30s switch buffer, 1m idle guard). Click to turn OFF for manual timer control.'
                      : 'Auto-Display Tracking is OFF. Click to turn ON automatic screen window tracking.'
                  }
                  className={`inline-flex items-center gap-1.5 h-7 px-2 rounded-md border text-[12.5px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                    autoDisplayEnabled
                      ? 'border-blue-500/40 bg-blue-500/10 text-blue-700 dark:text-blue-300 hover:bg-blue-500/20'
                      : 'border-slate-300 dark:border-slate-700 text-slate-600 dark:text-[#94A3B8] hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {autoDisplayEnabled ? (
                    <Monitor className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <MonitorOff className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span className="hidden lg:inline">
                    {autoDisplayEnabled ? 'Auto: ON' : 'Auto: OFF'}
                  </span>
                </button>

                {activeTimer && (hubOpen || activeTab !== 'focus') && (
                  <button
                    type="button"
                    onClick={() => handleSelectWorkspaceTab('focus')}
                    className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border border-blue-500/35 bg-blue-500/10 font-mono tabular-nums text-sm font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-500/20 shrink-0"
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                        activeTimer.isPaused ? 'bg-amber-500' : 'bg-red-500 animate-pulse'
                      }`}
                      aria-hidden="true"
                    />
                    {formatTimerClock(elapsedSeconds)}
                    {activeTimer.autoPausedIdle && (
                      <span className="text-[12.5px] font-sans font-medium text-amber-500">
                        · Idle
                      </span>
                    )}
                  </button>
                )}
              </div>

              {/* Row 2: Selected Project/Client + Client Local Time + Live Power Telemetry */}
            <div className="hidden sm:flex items-center gap-2 text-slate-500 dark:text-[#94A3B8] max-w-[440px] h-7">
              {selectedProject ? (
                <button
                  type="button"
                  onClick={() => setInspectedItem({ kind: 'project', id: selectedProject.id })}
                  title="Inspect project details"
                  className="inline-flex items-center gap-2 min-w-0 hover:opacity-80 transition-opacity"
                >
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: selectedProject.color }}
                    aria-hidden="true"
                  />
                  <span className="truncate font-medium text-slate-700 dark:text-[#F1F5F9]">
                    {headerClient
                      ? `${headerClient.name} · ${selectedProject.name}`
                      : selectedProject.name}
                  </span>
                </button>
              ) : headerClient ? (
                <button
                  type="button"
                  onClick={() => setInspectedItem({ kind: 'client', id: headerClient.id })}
                  title="Inspect client details"
                  className="truncate font-medium text-slate-700 dark:text-[#F1F5F9] hover:opacity-80 transition-opacity"
                >
                  {headerClient.name}
                </button>
              ) : (
                <span className="truncate font-medium text-slate-600 dark:text-[#CBD5E1]">
                  All Projects
                </span>
              )}

              {headerClientLocalTime && (
                <span
                  title={headerClientLocalTime.statusLabel}
                  className="inline-flex items-center gap-1.5 pl-2 ml-0.5 border-l border-slate-200/80 dark:border-white/[0.1] font-mono tabular-nums text-[12.5px] text-slate-600 dark:text-[#CBD5E1] whitespace-nowrap shrink-0"
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                      headerClientLocalTime.isBusinessHours ? 'bg-emerald-500' : 'bg-amber-400'
                    }`}
                    aria-hidden="true"
                  />
                  <span>{headerClientLocalTime.formattedTime}</span>
                </span>
              )}

              {livePowerTelemetry && (
                <button
                  type="button"
                  onClick={() => setSettingsOpen(true)}
                  title={`${livePowerTelemetry.deviceId || deviceId} (${
                    livePowerTelemetry.deviceType === 'laptop' ? 'Laptop' : 'Desktop PC'
                  }) · ${livePowerTelemetry.label}: ${livePowerTelemetry.watts.toFixed(1)}W · CPU ${
                    livePowerTelemetry.cpuLoadPercent
                  }%${
                    typeof livePowerTelemetry.batteryPercent === 'number'
                      ? ` · Battery ${livePowerTelemetry.batteryPercent}%`
                      : ''
                  }${
                    typeof livePowerTelemetry.cpuPackageWatts === 'number' ||
                    typeof livePowerTelemetry.gpuPowerWatts === 'number'
                      ? ` · Sensors CPU ${livePowerTelemetry.cpuPackageWatts ?? 0}W / GPU ${livePowerTelemetry.gpuPowerWatts ?? 0}W`
                      : ''
                  } — Click to configure Power Profile`}
                  className="inline-flex items-center gap-1 pl-2 ml-0.5 border-l border-slate-200/80 dark:border-white/[0.1] font-mono tabular-nums text-[12px] text-slate-600 dark:text-[#CBD5E1] hover:text-amber-600 dark:hover:text-amber-300 transition-colors whitespace-nowrap shrink-0"
                >
                  <Zap className="w-3 h-3 text-amber-500 shrink-0" aria-hidden="true" />
                  <span>
                    {Math.round(livePowerTelemetry.watts)}W · {livePowerTelemetry.label}
                  </span>
                </button>
              )}
            </div>
            </div>
          </div>

          {/* Workspace Navigation Tabs: full-width clean wrap on mobile; single-line-first on desktop */}
          <nav
            className="flex items-center flex-wrap gap-1 w-full lg:w-auto lg:flex-1 lg:order-1 min-w-0 pt-1.5 border-t border-slate-200/70 dark:border-white/[0.06] lg:pt-0 lg:border-t-0"
            aria-label="Workspace sections"
          >
            {TOP_WORKSPACE_TABS.map((tab) => {
              const Icon = tab.icon;
              const isActive = !hubOpen && activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => handleSelectWorkspaceTab(tab.id)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`relative h-7 inline-flex items-center gap-1.5 px-2 sm:px-2.5 rounded-md text-[12.5px] sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                    isActive
                      ? 'bg-blue-50 text-slate-900 dark:bg-white/[0.08] dark:text-[#F1F5F9]'
                      : 'text-slate-600 dark:text-[#94A3B8] hover:bg-slate-100/80 dark:hover:bg-white/[0.04] hover:text-slate-900 dark:hover:text-[#F1F5F9]'
                  }`}
                >
                  <Icon
                    className={`w-3.5 h-3.5 shrink-0 ${
                      isActive
                        ? 'text-blue-600 dark:text-blue-400'
                        : 'text-slate-400 dark:text-[#94A3B8]'
                    }`}
                  />
                  <span>{tab.label}</span>
                  {tab.id === 'meetings' && isMeetingListening && (
                    <span
                      className="w-1.5 h-1.5 rounded-full bg-red-500 animate-pulse shrink-0"
                      title="Live Meeting Minutes recording active"
                      aria-hidden="true"
                    />
                  )}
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
        </header>

        {/* Main Viewport */}
        <main className={`flex-1 min-w-0 ${hubOpen ? 'min-h-0 flex flex-col' : ''}`}>
          {hubOpen ? (
            <Suspense fallback={<div className="p-6"><ViewLoadingFallback /></div>}>
              <InboxBrowserHubModal
                onReadyReply={handleReadyReplyFromOpenMessage}
                onOpenSettings={() => {
                  closeInboxHub();
                  setSettingsOpen(true);
                }}
              />
            </Suspense>
          ) : (
            <>
              {activeTab === 'focus' && (
                <FocusWorkspaceView
                  selectedProjectId={selectedProjectId}
                  onSelectProject={setSelectedProjectId}
                  onOpenManualEntry={handleOpenManualEntry}
                  onOpenPopoutOverlay={() => setPopoutTriggerNonce((n) => n + 1)}
                  isPopoutOpen={isPopoutOpen}
                  onOpenWrapUp={() => setWrapUpOpen(true)}
                  onDraftCheckIn={handleDraftCheckIn}
                  onInspectItem={setInspectedItem}
                />
              )}

              {activeTab !== 'focus' && (
                <div className="max-w-[1160px] w-full mx-auto px-3 sm:px-8 lg:px-10 py-5 lg:py-8 pb-24">
                  <Suspense fallback={<ViewLoadingFallback />}>
                    {activeTab === 'overview' && (
                      <OverviewView
                        selectedProjectId={selectedProjectId}
                        onNavigate={setActiveTab}
                        onFocusProject={(projectId) => {
                          setSelectedProjectId(projectId);
                          setActiveTab('focus');
                        }}
                        onOpenManualEntry={handleOpenManualEntry}
                        onStartTaskTimer={(task) => void handleStartTaskTimer(task)}
                        onOpenWrapUp={() => setWrapUpOpen(true)}
                        onDraftCheckIn={handleDraftCheckIn}
                        onInspectItem={setInspectedItem}
                      />
                    )}
                    {activeTab === 'timer' && (
                      <TimerLogsView
                        selectedProjectId={selectedProjectId}
                        onOpenManualEntry={handleOpenManualEntry}
                        onInspectItem={setInspectedItem}
                      />
                    )}
                    {activeTab === 'projects' && (
                      <ProjectsTasksView
                        onStartTaskTimer={(task) => void handleStartTaskTimer(task)}
                        onInspectItem={setInspectedItem}
                        onOpenAddClient={() => setCreateModal({ kind: 'client' })}
                        onOpenAddProject={(clientId) =>
                          setCreateModal({ kind: 'project', clientId: clientId ?? null })
                        }
                      />
                    )}
                    {activeTab === 'reports' && (
                      <WeeklyReportView selectedProjectId={selectedProjectId} />
                    )}
                    {activeTab === 'insights' && (
                      <AiInsightsView onOpenSettings={() => setSettingsOpen(true)} />
                    )}
                    {activeTab === 'email' && (
                      <EmailReplyView
                        selectedProjectId={selectedProjectId}
                        onOpenSettings={() => setSettingsOpen(true)}
                        checkInRequest={checkInRequest}
                        readyReplyRequest={readyReplyRequest}
                      />
                    )}
                    {activeTab === 'meetings' && (
                      <MeetingMinutesView
                        selectedProjectId={selectedProjectId}
                        onOpenSettings={() => setSettingsOpen(true)}
                      />
                    )}
                    {activeTab === 'finance' && (
                      <FinanceView
                        onOpenSettings={() => setSettingsOpen(true)}
                        onInspectItem={setInspectedItem}
                        onOpenInboxHub={(platform) => openInboxHub(platform)}
                      />
                    )}
                  </Suspense>
                </div>
              )}
            </>
          )}
        </main>
      </div>

      {/* Always-on-top compact floating overlay timer (only loaded when timer/popout active) */}
      {(activeTimer || isPopoutOpen || popoutTriggerNonce > 0) && (
        <Suspense fallback={null}>
          <FloatingTimerOverlay
            onOpenWatchView={() => handleSelectWorkspaceTab('focus')}
            popoutTriggerNonce={popoutTriggerNonce}
            onPopoutStateChange={setIsPopoutOpen}
          />
        </Suspense>
      )}

      {activeReminder && (
        <div
          role="status"
          aria-live="polite"
          className="fixed top-16 right-4 z-50 w-72 bg-white dark:bg-[#141720] border border-slate-200 dark:border-white/[0.1] rounded-xl px-4 py-3 shadow-lg flex items-start gap-3 no-print"
        >
          <Bell className="w-4 h-4 text-blue-600 dark:text-blue-400 mt-0.5 shrink-0" />
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold text-slate-900 dark:text-[#F1F5F9]">
              {activeReminder.title}
            </p>
            <p className="mt-0.5 text-[12.5px] text-slate-500 dark:text-[#94A3B8] truncate">
              {activeReminder.subtitle}
            </p>
          </div>
          <button
            type="button"
            onClick={dismissReminder}
            aria-label="Dismiss reminder"
            className="p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-[#F1F5F9] rounded"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* In-app pop-up notification when background inbox check detects a new email or message */}
      {!hubOpen && activePopupAlert && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed ${
            activeReminder ? 'top-36' : 'top-20'
          } right-4 z-50 w-80 sm:w-96 bg-white dark:bg-[#141926] border border-blue-500/45 rounded-xl p-3.5 shadow-[0_12px_32px_-8px_rgba(37,99,235,0.45)] ring-1 ring-blue-500/20 no-print`}
        >
          <div className="flex items-start gap-3">
            <span className="relative flex h-2.5 w-2.5 mt-1.5 shrink-0" aria-hidden="true">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-blue-400 opacity-80" />
              <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-blue-500" />
            </span>

            <div className="flex-1 min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span
                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-semibold border ${
                    AGENT_PLATFORM_MAP[activePopupAlert.platform].pillClass
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      AGENT_PLATFORM_MAP[activePopupAlert.platform].dotClass
                    }`}
                  />
                  <span>{activePopupAlert.platformLabel}</span>
                </span>
                {activePopupAlert.matchedProjectName && (
                  <span className="px-1.5 py-0.5 rounded text-[11px] font-semibold bg-blue-500/12 text-blue-700 dark:text-blue-300 border border-blue-500/25 truncate max-w-[140px]">
                    {activePopupAlert.matchedProjectName}
                  </span>
                )}
              </div>

              <p className="mt-1.5 text-[13.5px] font-semibold text-slate-900 dark:text-slate-100 truncate">
                New message from {activePopupAlert.sender}
              </p>
              <p className="mt-0.5 text-[12.5px] text-slate-600 dark:text-slate-300 line-clamp-2 leading-snug">
                {activePopupAlert.subject !== '(New Message)'
                  ? activePopupAlert.subject
                  : activePopupAlert.preview || 'Click to open in Inbox Hub'}
              </p>

              <div className="mt-2.5 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => openAlertInInboxHub(activePopupAlert)}
                  className="h-7 px-2.5 inline-flex items-center gap-1.5 rounded-md text-[12px] font-semibold bg-blue-600 hover:bg-blue-700 text-white transition-colors"
                >
                  <Globe className="w-3 h-3" />
                  <span>Open in Inbox Hub</span>
                </button>
                <button
                  type="button"
                  onClick={dismissPopupAlert}
                  className="h-7 px-2 rounded-md text-[12px] font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100"
                >
                  Dismiss
                </button>
              </div>
            </div>

            <button
              type="button"
              onClick={dismissPopupAlert}
              aria-label="Close message notification"
              className="p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-100 rounded shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      <OfflineIndicator />

      {manualModalOpen && (
        <Suspense fallback={null}>
          <ManualEntryModal
            open={manualModalOpen}
            editingEntry={editingEntry}
            defaultProjectId={selectedProject?.id}
            onClose={() => {
              setManualModalOpen(false);
              setEditingEntry(null);
            }}
          />
        </Suspense>
      )}

      {inspectedItem && (
        <Suspense fallback={null}>
          <ItemDetailsModal
            item={inspectedItem}
            onClose={() => setInspectedItem(null)}
            onAfterDelete={(deleted) => {
              if (deleted.kind === 'project' && selectedProjectId === deleted.id) {
                setSelectedProjectId('all');
              }
              if (deleted.kind === 'client' && selectedClientId === deleted.id) {
                setSelectedClientId(null);
              }
            }}
          />
        </Suspense>
      )}

      {createModal && (
        <Suspense fallback={null}>
          <CreateClientProjectModal
            modal={createModal}
            onClose={() => setCreateModal(null)}
            onClientCreated={(clientId) => {
              setSelectedClientId(clientId);
            }}
            onProjectCreated={(projectId, clientId) => {
              if (clientId) {
                setSelectedClientId(clientId);
              }
              setSelectedProjectId(projectId);
              setActiveTab('focus');
              setMobileMenuOpen(false);
            }}
          />
        </Suspense>
      )}

      {wrapUpOpen && (
        <Suspense fallback={null}>
          <DailyWrapUpModal open={wrapUpOpen} onClose={() => setWrapUpOpen(false)} />
        </Suspense>
      )}

      {settingsOpen && (
        <Suspense fallback={null}>
          <SettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />
        </Suspense>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <WorkspaceProvider>
          <MeetingRecorderProvider>
            <AgentInboxProvider>
              <WorkspaceShell />
            </AgentInboxProvider>
          </MeetingRecorderProvider>
        </WorkspaceProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}
