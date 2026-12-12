import { useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  Bell,
  Clock,
  Globe,
  Inbox,
  LayoutDashboard,
  Loader2,
  Mail,
  Menu,
  Mic,
  Monitor,
  MonitorOff,
  RefreshCw,
  Wallet,
  Watch,
  X,
  Zap,
} from 'lucide-react';
import { AgentInboxDrawer } from './components/AgentInboxDrawer';
import {
  CreateClientProjectModal,
  type CreateEntityModalState,
} from './components/CreateClientProjectModal';
import { DailyWrapUpModal } from './components/DailyWrapUpModal';
import { EmailReplyView } from './components/EmailReplyView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FinanceView } from './components/FinanceView';
import { FloatingTimerOverlay } from './components/FloatingTimerOverlay';
import { FocusWorkspaceView } from './components/FocusWorkspaceView';
import { InboxBrowserHubModal } from './components/InboxBrowserHubModal';
import { ItemDetailsModal } from './components/ItemDetailsModal';
import { ManualEntryModal } from './components/ManualEntryModal';
import { MeetingMinutesView } from './components/MeetingMinutesView';
import { OverviewView } from './components/OverviewView';
import { OfflineIndicator } from './components/PWAInstallButton';
import { ProjectsTasksView } from './components/ProjectsTasksView';
import { SettingsModal } from './components/SettingsModal';
import { Sidebar } from './components/Sidebar';
import { TimerLogsView } from './components/TimerLogsView';
import { WeeklyReportView } from './components/WeeklyReportView';
import { AgentInboxProvider, useAgentInbox } from './context/AgentInboxContext';
import {
  MeetingRecorderProvider,
  useMeetingRecorder,
} from './context/MeetingRecorderContext';
import { ThemeProvider } from './context/ThemeContext';
import { useWorkspace, WorkspaceProvider } from './context/WorkspaceContext';
import { formatTimerClock } from './lib/formatters';
import { getClientLocalTimeInfo, resolveClientForProject } from './lib/productivityUtils';
import type {
  AgentInboxSummary,
  OpenInboxExtractedMessage,
} from './lib/agentInboxService';
import type {
  CheckInDraftRequest,
  InspectableEntity,
  Task,
  TimeEntry,
  WorkspaceTab,
} from './types/models';

const TOP_WORKSPACE_TAB_ROWS: Array<
  Array<{
    id: WorkspaceTab;
    label: string;
    icon: typeof Watch;
  }>
> = [
  [
    { id: 'focus', label: 'Focus Watch', icon: Watch },
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'timer', label: 'Time Logs', icon: Clock },
  ],
  [
    { id: 'reports', label: 'Reports', icon: BarChart3 },
    { id: 'email', label: 'Email Reply', icon: Mail },
    { id: 'meetings', label: 'Meeting Minutes', icon: Mic },
    { id: 'finance', label: 'Finance', icon: Wallet },
  ],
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
    newSummaryCount,
    hubOpen,
    isScanning: isInboxScanning,
    readyReplyRequest,
    openInboxHub,
    closeInboxHub,
    openAgentDrawer,
    checkAllInboxes,
    triggerReadyReply,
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
      return {
        dotClass: 'bg-sky-500 animate-pulse',
        badgeClass: 'border-sky-500/35 bg-sky-500/10 text-sky-700 dark:text-sky-300',
        label: 'Auto-Tracking: Misc',
        tooltip:
          'No active project or keyword detected on screen. Logging active PC time under Misc.',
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

  const handleReadyReplyFromSummary = (summary: AgentInboxSummary) => {
    triggerReadyReply(summary);
    applyMatchedWorkspaceSelection(summary);
    setActiveTab('email');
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
        hubOpen ? 'h-screen overflow-hidden' : 'min-h-screen'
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
        {/* Top Workspace Two-Line Navigation Tabs + Right-Pinned Timer & Status */}
        <header className="sticky top-0 z-30 min-h-[68px] py-2 px-4 sm:px-6 lg:px-8 border-b border-slate-200/80 dark:border-white/[0.07] bg-white/95 dark:bg-[#0B0D12]/95 backdrop-blur-sm flex items-center justify-between gap-3 shrink-0 no-print">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 -ml-1 text-slate-600 dark:text-[#94A3B8] hover:text-slate-900 dark:hover:text-[#F1F5F9] rounded-md shrink-0"
              aria-label="Open navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>

            <nav
              className="flex flex-col gap-1 min-w-0"
              aria-label="Workspace sections"
            >
              {TOP_WORKSPACE_TAB_ROWS.map((row, rowIndex) => (
                <div
                  key={rowIndex}
                  className="flex items-center flex-wrap gap-1"
                >
                  {row.map((tab) => {
                    const Icon = tab.icon;
                    const isActive = !hubOpen && activeTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => handleSelectWorkspaceTab(tab.id)}
                        aria-current={isActive ? 'page' : undefined}
                        className={`relative h-7 inline-flex items-center gap-1.5 px-2.5 rounded-md text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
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
                </div>
              ))}
            </nav>
          </div>

          {/* Right Context Indicator: Always-Pinned Live Timer + Unified Agent Inbox + Auto-Display Tracking Status */}
          <div className="flex flex-col items-end justify-center gap-1 shrink-0 text-[12.5px]">
            {/* Row 1: Unified Check All Inboxes + Inbox Hub + Agent Inbox + Meeting Indicator + Auto-Display Tracking */}
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                disabled={isInboxScanning}
                onClick={() => void checkAllInboxes({ openDrawerOnNew: true })}
                title="Scan all logged-in tabs (Gmail, Zoho Mail, Fiverr, Upwork) for unread client messages and Bengali-English summaries"
                className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#141720] text-[12.5px] font-medium text-slate-700 dark:text-[#CBD5E1] hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-[#F1F5F9] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
              >
                {isInboxScanning ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-500 shrink-0" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                )}
                <span className="hidden xl:inline">
                  {isInboxScanning ? 'Checking...' : 'Check All Inboxes'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => (hubOpen ? closeInboxHub() : openInboxHub())}
                aria-pressed={hubOpen}
                title={
                  hubOpen
                    ? 'Close Inbox Browser Hub and return to workspace'
                    : 'Open full-screen Inbox Browser Hub (Gmail, Zoho Mail, Fiverr, Upwork)'
                }
                className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border text-[12.5px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                  hubOpen
                    ? 'border-blue-500/50 bg-blue-600 text-white hover:bg-blue-700'
                    : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-[#141720] text-slate-700 dark:text-[#CBD5E1] hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-[#F1F5F9]'
                }`}
              >
                <Globe
                  className={`w-3.5 h-3.5 shrink-0 ${
                    hubOpen ? 'text-white' : 'text-slate-500 dark:text-slate-400'
                  }`}
                />
                <span className="hidden lg:inline">Inbox Hub</span>
              </button>

              <button
                type="button"
                onClick={() => openAgentDrawer()}
                title="Open unified Agent Inbox summaries drawer"
                className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border text-[12.5px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                  newSummaryCount > 0
                    ? 'border-blue-500/45 bg-blue-500/12 text-blue-700 dark:text-blue-300 hover:bg-blue-500/20'
                    : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-[#141720] text-slate-700 dark:text-[#CBD5E1] hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Inbox className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden md:inline">Agent Inbox</span>
                {newSummaryCount > 0 && (
                  <span className="px-1.5 py-0.2 rounded text-[11px] font-mono tabular-nums bg-blue-600 text-white">
                    {newSummaryCount}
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
                className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border text-[12.5px] font-medium tabular-nums max-w-[190px] sm:max-w-[240px] xl:max-w-[300px] transition-colors ${autoStatusMeta.badgeClass}`}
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
        </header>

        {/* Main Viewport */}
        <main className={`flex-1 min-w-0 ${hubOpen ? 'min-h-0 flex flex-col' : ''}`}>
          {hubOpen ? (
            <InboxBrowserHubModal
              onReadyReply={handleReadyReplyFromOpenMessage}
              onOpenSettings={() => {
                closeInboxHub();
                setSettingsOpen(true);
              }}
            />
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
                <div className="max-w-[1160px] w-full mx-auto px-5 sm:px-8 lg:px-10 py-6 lg:py-8 pb-24">
                  {activeTab === 'overview' && (
                    <OverviewView
                      selectedProjectId={selectedProjectId}
                      onNavigate={setActiveTab}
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
                </div>
              )}
            </>
          )}
        </main>
      </div>

      {/* Always-on-top compact floating overlay timer */}
      <FloatingTimerOverlay
        onOpenWatchView={() => handleSelectWorkspaceTab('focus')}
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

      <DailyWrapUpModal open={wrapUpOpen} onClose={() => setWrapUpOpen(false)} />

      <AgentInboxDrawer
        onOpenSettings={() => setSettingsOpen(true)}
        onReadyReply={handleReadyReplyFromSummary}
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
