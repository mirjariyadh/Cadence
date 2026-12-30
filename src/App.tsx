import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  Globe,
  Menu,
  Monitor,
  MonitorOff,
  RefreshCw,
  X,
  Zap,
} from 'lucide-react';
import type { ChangeSheetPreselectRequest } from './components/BeforeAfterChangeSheetView';
import {
  BottomTelemetryBar,
  type BottomCaptureLaunchRequest,
} from './components/BottomTelemetryBar';
import type { CreateEntityModalState } from './components/CreateClientProjectModal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FocusWorkspaceView } from './components/FocusWorkspaceView';
import { GlobalClipboardMenu } from './components/GlobalClipboardMenu';
import { OfflineIndicator } from './components/PWAInstallButton';
import { PRIMARY_NAV_ITEMS, Sidebar } from './components/Sidebar';
import {
  WorkspaceTabBar,
  loadStoredOpenTabs,
  saveStoredOpenTabs,
  type OpenTabId,
} from './components/WorkspaceTabBar';
import {
  TaskQuadMenu,
  type TaskQuadChangeSheetPayload,
  type TaskQuadManualLogPayload,
  type TaskQuadMenuRequest,
} from './components/TaskQuadMenu';
import { AgentInboxProvider, useAgentInbox } from './context/AgentInboxContext';
import { isProjectLockedForTracking } from './lib/autoTrackerUtils';
import { applyCrewStripOffsetToDom } from './lib/devicePrefsService';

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
const TimeZoneCompareView = lazy(() =>
  import('./components/TimeZoneCompareView').then((m) => ({ default: m.TimeZoneCompareView }))
);
const QuickChatRefinerView = lazy(() =>
  import('./components/QuickChatRefinerView').then((m) => ({ default: m.QuickChatRefinerView }))
);
const EngineeringScratchpadView = lazy(() =>
  import('./components/EngineeringScratchpadView').then((m) => ({
    default: m.EngineeringScratchpadView,
  }))
);
const QuoteEstimatorView = lazy(() =>
  import('./components/QuoteEstimatorView').then((m) => ({ default: m.QuoteEstimatorView }))
);
const AiInstructorView = lazy(() =>
  import('./components/AiInstructorView').then((m) => ({ default: m.AiInstructorView }))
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
const SettingsView = lazy(() =>
  import('./components/SettingsView').then((m) => ({ default: m.SettingsView }))
);
const ScreenCaptureModal = lazy(() =>
  import('./components/ScreenCaptureModal').then((m) => ({ default: m.ScreenCaptureModal }))
);

function ViewLoadingFallback() {
  return (
    <div className="space-y-5 py-6 animate-pulse">
      <div className="h-8 w-52 rounded-full bg-white/60 dark:bg-white/10" />
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-8 h-52 rounded-[24px] bg-[#8A2C46]/15 dark:bg-[#8A2C46]/25" />
        <div className="lg:col-span-4 h-52 rounded-[24px] bg-white/55 dark:bg-white/[0.06]" />
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="h-28 rounded-[22px] bg-white/55 dark:bg-white/[0.06]" />
        <div className="h-28 rounded-[22px] bg-white/55 dark:bg-white/[0.06]" />
        <div className="h-28 rounded-[22px] bg-[#8A2C46]/15 dark:bg-[#8A2C46]/25" />
        <div className="h-28 rounded-[22px] bg-white/55 dark:bg-white/[0.06]" />
      </div>
    </div>
  );
}
import {
  MeetingRecorderProvider,
  useMeetingElapsedSeconds,
  useMeetingRecorder,
} from './context/MeetingRecorderContext';
import { ThemeProvider } from './context/ThemeContext';
import { useWorkspace, WorkspaceProvider } from './context/WorkspaceContext';
import { formatTimerClock } from './lib/formatters';
import { resolveBackupFileName } from './lib/localStorageService';
import { pickEnum, pickString, readTabState, writeTabState } from './lib/tabStateStorage';
import { getClientLocalTimeInfo, resolveClientForProject } from './lib/productivityUtils';
import {
  AGENT_PLATFORM_MAP,
  type OpenInboxExtractedMessage,
} from './lib/agentInboxService';
import type { SettingsCategoryId } from './components/SettingsView';
import type {
  CheckInDraftRequest,
  InspectableEntity,
  Task,
  TaskUpdateDraftRequest,
  TimeEntry,
  WorkspaceTab,
} from './types/models';

const VIEW_BREADCRUMB_MAP: Record<WorkspaceTab, { index?: string; group?: string; label: string }> = {
  focus: { index: '01', label: 'Focus' },
  overview: { index: '02', label: 'Overview' },
  projects: { label: 'Projects & Tasks' },
  timer: { label: 'Time Logs' },
  reports: { index: '03', label: 'Reports' },
  insights: { group: 'Tools', label: 'AI Insights' },
  email: { group: 'Tools', label: 'Email Reply' },
  meetings: { group: 'Tools', label: 'Meeting Minutes' },
  finance: { group: 'Tools', label: 'Finance' },
  timezone: { group: 'Tools', label: 'Time Zones' },
  chat_refiner: { group: 'Tools', label: 'Chat Refiner' },
  scratchpad: { group: 'Tools', label: 'Scratchpad' },
  quote_estimator: { group: 'Tools', label: 'Quote Estimator' },
  ai_instructor: { group: 'Tools', label: 'AI Instructor' },
  settings: { group: 'System', label: 'Settings & Backup' },
};

function MeetingHeaderElapsedLabel({ label }: { label: string }) {
  const meetingElapsedSeconds = useMeetingElapsedSeconds();
  return (
    <span>
      {label} · {formatTimerClock(meetingElapsedSeconds)}
    </span>
  );
}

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
    syncingJson,
    dismissReminder,
    startTimer,
    toggleAutoDisplayTracking,
    syncJsonBackup,
    loadHistoricalModularData,
  } = useWorkspace();

  const {
    isListening: isMeetingListening,
    stoppingAndSummarizing: isMeetingStopping,
    generatingMinutes: isMeetingGenerating,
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
    clearReadyReplyRequest,
    triggerReadyReplyFromOpenMessage,
  } = useAgentInbox();

  const savedNavState = useMemo(() => readTabState('cadence_app_nav_state_v1'), []);
  const VALID_WORKSPACE_TABS: readonly WorkspaceTab[] = [
    'focus',
    'overview',
    'timer',
    'projects',
    'reports',
    'insights',
    'email',
    'meetings',
    'finance',
    'timezone',
    'chat_refiner',
    'scratchpad',
    'quote_estimator',
    'ai_instructor',
    'settings',
  ];
  const VALID_SETTINGS_CATEGORIES: readonly SettingsCategoryId[] = [
    'workspace',
    'device_power',
    'appearance',
    'notifications',
    'sync_backup',
    'ai_integrations',
    'advanced',
  ];

  const [activeTab, setActiveTab] = useState<WorkspaceTab>(() =>
    pickEnum(savedNavState?.activeTab, VALID_WORKSPACE_TABS, 'focus')
  );
  const [openTabs, setOpenTabs] = useState<OpenTabId[]>(() =>
    loadStoredOpenTabs(pickEnum(savedNavState?.activeTab, VALID_WORKSPACE_TABS, 'focus'))
  );
  const [selectedProjectId, setSelectedProjectId] = useState<string | 'all'>(() => {
    const saved = pickString(savedNavState?.selectedProjectId, 'all', 128);
    return saved || 'all';
  });
  const [selectedClientId, setSelectedClientId] = useState<string | null>(() => {
    const saved = savedNavState?.selectedClientId;
    return typeof saved === 'string' && saved.trim() ? saved.slice(0, 128) : null;
  });
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [settingsCategory, setSettingsCategory] = useState<SettingsCategoryId>(() =>
    pickEnum(savedNavState?.settingsCategory, VALID_SETTINGS_CATEGORIES, 'workspace')
  );
  const [wrapUpOpen, setWrapUpOpen] = useState(false);
  const [manualModalOpen, setManualModalOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<TimeEntry | null>(null);
  const [manualEntryDefaults, setManualEntryDefaults] =
    useState<TaskQuadManualLogPayload | null>(null);
  const [inspectedItem, setInspectedItem] = useState<InspectableEntity | null>(null);
  const [createModal, setCreateModal] = useState<CreateEntityModalState>(null);
  const [popoutTriggerNonce, setPopoutTriggerNonce] = useState(0);
  const [quickAddFocusNonce, setQuickAddFocusNonce] = useState(0);
  const [bottomCaptureRequest, setBottomCaptureRequest] =
    useState<BottomCaptureLaunchRequest | null>(null);
  const [quadMenuRequest, setQuadMenuRequest] = useState<TaskQuadMenuRequest | null>(null);
  const [changeSheetRequest, setChangeSheetRequest] =
    useState<ChangeSheetPreselectRequest | null>(null);
  const [isPopoutOpen, setIsPopoutOpen] = useState(false);
  const [showFloatingTimerOverlay, setShowFloatingTimerOverlay] = useState(false);
  const [checkInRequest, setCheckInRequest] = useState<CheckInDraftRequest | null>(null);
  const [taskUpdateRequest, setTaskUpdateRequest] = useState<TaskUpdateDraftRequest | null>(null);
  const [clockTick, setClockTick] = useState(() => Date.now());
  const [syncFeedback, setSyncFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );

  // Crew animation now lives inside the Stopwatch background; keep bottom clearance at 32px
  useEffect(() => {
    applyCrewStripOffsetToDom(false);
  }, []);

  // Tick every 30s so client local time in top header stays live
  useEffect(() => {
    const id = window.setInterval(() => setClockTick(Date.now()), 30000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (!syncFeedback) return;
    const timeout = window.setTimeout(() => setSyncFeedback(null), 3500);
    return () => window.clearTimeout(timeout);
  }, [syncFeedback]);

  const syncTooltip = useMemo(() => {
    const fileName = resolveBackupFileName(settings.jsonBackupFileName);
    const dir = (settings.jsonBackupPath || '').trim().replace(/[\\/]+$/, '');
    return dir
      ? `Sync CadenceData backup (${dir}/${fileName})`
      : `Sync JSON backup (${fileName}) — Click to configure or sync`;
  }, [settings.jsonBackupPath, settings.jsonBackupFileName]);

  const handleQuickSync = async () => {
    setSyncFeedback(null);
    const res = await syncJsonBackup({ silent: false, promptFolderIfMissing: true });
    if (res.mode === 'canceled' && !res.message) return;
    setSyncFeedback({
      type: res.ok ? 'ok' : 'err',
      text: res.message || (res.ok ? 'Synced' : 'Sync failed'),
    });
  };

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

  // Persist last active tab, sidebar scope, and settings category across app reloads
  useEffect(() => {
    if (projects.length === 0 && selectedProjectId !== 'all') {
      writeTabState('cadence_app_nav_state_v1', {
        activeTab,
        selectedProjectId,
        selectedClientId,
        settingsCategory,
      });
      return;
    }
    writeTabState('cadence_app_nav_state_v1', {
      activeTab,
      selectedProjectId,
      selectedClientId,
      settingsCategory,
    });
  }, [activeTab, selectedProjectId, selectedClientId, settingsCategory, projects.length]);

  // Preserve 'all' explicitly; only fall back to 'all' if a specific selected project was deleted
  useEffect(() => {
    if (selectedProjectId === 'all' || projects.length === 0) return;
    if (!projects.some((p) => p.id === selectedProjectId)) {
      setSelectedProjectId('all');
    }
  }, [projects, selectedProjectId]);

  const lastHandledAutoSelectNonceRef = useRef<number | null>(null);

  // Automatically select the matched project only once per new Full-Display Auto-Tracking switch
  useEffect(() => {
    if (!lastAutoSelectedProject?.projectId) return;
    if (lastHandledAutoSelectNonceRef.current === lastAutoSelectedProject.nonce) return;
    const matchedProject = projects.find((p) => p.id === lastAutoSelectedProject.projectId);
    if (!matchedProject) return;
    lastHandledAutoSelectNonceRef.current = lastAutoSelectedProject.nonce;
    setSelectedProjectId(matchedProject.id);
    setSelectedClientId(matchedProject.clientId || null);
  }, [lastAutoSelectedProject, projects]);

  // Ensure native Electron WebContentsView closes if another modal or mobile sidebar opens
  useEffect(() => {
    if (
      hubOpen &&
      (mobileMenuOpen ||
        wrapUpOpen ||
        manualModalOpen ||
        Boolean(inspectedItem) ||
        Boolean(createModal) ||
        Boolean(bottomCaptureRequest))
    ) {
      closeInboxHub();
    }
  }, [
    hubOpen,
    mobileMenuOpen,
    wrapUpOpen,
    manualModalOpen,
    inspectedItem,
    createModal,
    bottomCaptureRequest,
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
        dotClass: 'bg-amber-400 dark:bg-cadence-warning',
        badgeClass:
          'border-amber-500/40 dark:border-cadence-warning/45 bg-amber-500/10 text-amber-700 dark:text-cadence-warning',
        label: 'Auto-Paused · Idle',
        tooltip:
          'System idle for 60s+. Timer paused automatically (idle minute subtracted) and will resume on mouse or keyboard activity.',
      };
    }
    if (!autoDisplayEnabled || autoTrackerStatus.mode === 'off') {
      return {
        dotClass: 'bg-slate-400 dark:bg-cadence-muted/60',
        badgeClass:
          'border-slate-200 dark:border-cadence-border bg-slate-50 dark:bg-cadence-card text-slate-600 dark:text-cadence-muted',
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
        dotClass: 'bg-amber-400 dark:bg-cadence-warning animate-pulse',
        badgeClass:
          'border-amber-500/45 dark:border-cadence-warning/50 bg-amber-500/10 text-amber-700 dark:text-cadence-warning',
        label: `Switching → ${autoTrackerStatus.pendingProjectName} (${autoTrackerStatus.pendingSwitchRemainingSec}s)`,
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
        dotClass: 'bg-emerald-500 dark:bg-cadence-success animate-pulse',
        badgeClass:
          'border-emerald-500/35 dark:border-cadence-success/40 bg-emerald-500/10 text-emerald-700 dark:text-cadence-success',
        label: `Auto: ${target}`,
        tooltip: matchHint,
      };
    }
    if (autoTrackerStatus.mode === 'tracking_misc') {
      const miscTarget = autoTrackerStatus.taskTitle
        ? `Misc › ${autoTrackerStatus.taskTitle}`
        : 'Misc';
      return {
        dotClass: 'bg-[#8A2C46] dark:bg-[#F09AB0] animate-pulse',
        badgeClass:
          'border-[#8A2C46]/30 bg-[#8A2C46]/10 dark:bg-[#8A2C46]/25 text-[#8A2C46] dark:text-[#F6C4D1]',
        label: `Auto: ${miscTarget}`,
        tooltip: autoTrackerStatus.taskTitle
          ? settings.autoCompleteArchiveMiscTasksEnabled !== false
            ? `No active project matched. Logging "${autoTrackerStatus.taskTitle}" under System › Misc (auto-completed & archived when finished).`
            : `No active project matched. Logging "${autoTrackerStatus.taskTitle}" under System › Misc.`
          : 'No active project or keyword detected on screen. Logging active PC time under System › Misc.',
      };
    }
    if (autoTrackerStatus.mode === 'manual') {
      return {
        dotClass: 'bg-[#8A2C46] dark:bg-[#F09AB0]',
        badgeClass:
          'border-[#8A2C46]/30 bg-[#8A2C46]/10 dark:bg-[#8A2C46]/25 text-[#8A2C46] dark:text-[#F6C4D1]',
        label: 'Manual Timer',
        tooltip:
          'Manual Focus Watch timer is paused. Resume or stop it for auto-display tracking.',
      };
    }
    return {
      dotClass: 'bg-[#8A2C46] dark:bg-[#F09AB0]',
      badgeClass:
        'border-white/60 dark:border-white/12 bg-white/65 dark:bg-white/[0.06] text-[#5C454A] dark:text-[#E7D8D4]',
      label: 'Auto-Track: Ready',
      tooltip:
        'Scanning visible display windows every 4 seconds (foreground priority, 30s switch buffer, 1m idle guard).',
    };
  }, [
    autoTrackerStatus,
    autoDisplayEnabled,
    activeTimer?.autoPausedIdle,
    settings.autoCompleteArchiveMiscTasksEnabled,
  ]);

  const handleOpenManualEntry = (entry: TimeEntry | null = null) => {
    setManualEntryDefaults(null);
    setEditingEntry(entry);
    setManualModalOpen(true);
  };

  const handleOpenManualLogFromQuad = (payload: TaskQuadManualLogPayload) => {
    setEditingEntry(null);
    setManualEntryDefaults(payload);
    setManualModalOpen(true);
  };

  const handleExportChangeSheetFromQuad = (payload: TaskQuadChangeSheetPayload) => {
    if (hubOpen) {
      closeInboxHub();
    }
    setSelectedProjectId(payload.projectId);
    setChangeSheetRequest({
      nonce: Date.now(),
      projectId: payload.projectId,
      taskId: payload.taskId,
      subTaskId: payload.subTaskId,
    });
    setActiveTab('reports');
  };

  const handleStartTaskTimer = async (task: Task) => {
    const targetProject = projects.find((p) => p.id === task.projectId);
    if (targetProject && isProjectLockedForTracking(targetProject, clients)) {
      setSelectedProjectId(task.projectId);
      setActiveTab('focus');
      return;
    }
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

  const handleDraftTaskUpdateFromQuad = (req: Omit<TaskUpdateDraftRequest, 'nonce'>) => {
    if (hubOpen) {
      closeInboxHub();
    }
    setSelectedProjectId(req.projectId);
    setTaskUpdateRequest({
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

  const currentOpenTabId: OpenTabId = hubOpen ? 'inbox_hub' : activeTab;

  useEffect(() => {
    setOpenTabs((prev) => (prev.includes(currentOpenTabId) ? prev : [...prev, currentOpenTabId]));
  }, [currentOpenTabId]);

  useEffect(() => {
    saveStoredOpenTabs(openTabs);
  }, [openTabs]);

  const handleSelectOpenTab = (tabId: OpenTabId) => {
    if (tabId === 'inbox_hub') {
      openInboxHub();
      return;
    }
    if (hubOpen) {
      closeInboxHub();
    }
    setActiveTab(tabId);
  };

  const handleCloseOpenTab = (tabId: OpenTabId) => {
    const idx = openTabs.indexOf(tabId);
    if (idx === -1) return;

    const nextTabs = openTabs.filter((t) => t !== tabId);
    const targetIsClosing = currentOpenTabId === tabId;

    if (nextTabs.length === 0) {
      setOpenTabs(['focus']);
      if (hubOpen) closeInboxHub();
      setActiveTab('focus');
      return;
    }

    setOpenTabs(nextTabs);
    if (targetIsClosing) {
      const nextActive = nextTabs[Math.max(0, idx - 1)] || nextTabs[0] || 'focus';
      if (nextActive === 'inbox_hub') {
        openInboxHub();
      } else {
        if (hubOpen) closeInboxHub();
        setActiveTab(nextActive);
      }
    }
  };

  const handleCloseAllTabs = () => {
    if (hubOpen) {
      closeInboxHub();
    }
    setOpenTabs(['focus']);
    setActiveTab('focus');
  };

  const handleSelectWorkspaceTab = (tabId: WorkspaceTab) => {
    if (hubOpen) {
      closeInboxHub();
    }
    setActiveTab(tabId);
  };

  const handleOpenSettings = (category: SettingsCategoryId = 'workspace') => {
    if (hubOpen) {
      closeInboxHub();
    }
    setSettingsCategory(category);
    setActiveTab('settings');
  };

  const currentViewMeta = VIEW_BREADCRUMB_MAP[activeTab];
  const isFullHeightView = hubOpen || activeTab === 'settings';
  const hasBackupPath = Boolean((settings.jsonBackupPath || '').trim());

  // Unused export reference guard (keeps PRIMARY_NAV_ITEMS tree-shake clean if needed)
  void PRIMARY_NAV_ITEMS;

  const handleQuickAddTask = () => {
    if (hubOpen) {
      closeInboxHub();
    }
    setActiveTab('focus');
    window.setTimeout(() => {
      setQuickAddFocusNonce((n) => n + 1);
    }, 30);
  };

  return (
    <div
      className={`cadence-glass-app relative ${
        isFullHeightView
          ? 'h-[calc(100vh-var(--cadence-bottom-offset,48px))] overflow-hidden'
          : 'min-h-screen pb-[var(--cadence-bottom-offset,48px)] overflow-x-clip'
      } flex bg-transparent text-[#2B1B1E] dark:bg-transparent dark:text-[#FAF2EF] transition-colors`}
    >
      {/* Fixed ambient color orbs directly behind sidebar and workspace cards */}
      <div className="cadence-ambient-backdrop no-print" aria-hidden="true">
        <div className="cadence-ambient-orb cadence-orb-burgundy" />
        <div className="cadence-ambient-orb cadence-orb-rose" />
        <div className="cadence-ambient-orb cadence-orb-cream" />
        <div className="cadence-ambient-orb cadence-orb-plum" />
      </div>

      <div className="relative z-10 flex flex-1 min-w-0 min-h-0 bg-transparent">
      <Sidebar
        activeTab={activeTab}
        hubOpen={hubOpen}
        unreadAlertCount={unreadAlertCount}
        isMeetingListening={isMeetingListening}
        onSelectTab={handleSelectWorkspaceTab}
        onOpenInboxHub={() => openInboxHub()}
        selectedProjectId={selectedProjectId}
        selectedClientId={selectedClientId}
        onSelectClient={setSelectedClientId}
        onSelectProject={setSelectedProjectId}
        onOpenSettings={() => handleOpenSettings('workspace')}
        onInspectItem={setInspectedItem}
        onOpenAddClient={() => setCreateModal({ kind: 'client' })}
        onOpenAddProject={(clientId) => setCreateModal({ kind: 'project', clientId })}
        onOpenTaskQuadMenu={setQuadMenuRequest}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div
        data-cadence-keep-radius="true"
        className={`flex-1 flex flex-col min-w-0 cadence-main-glass-shell rounded-[28px] mx-2.5 my-2.5 lg:ml-2 lg:mr-3.5 lg:my-3.5 ${
          isFullHeightView ? 'min-h-0 overflow-hidden' : 'min-h-[calc(100vh-var(--cadence-bottom-offset,48px)-28px)]'
        }`}
      >
        {/* Streamlined Integrated Top Bar inside the Glass Workspace Shell */}
        <header
          data-cadence-chrome="header"
          data-cadence-keep-radius="true"
          className="sticky top-0 z-30 min-h-[46px] px-4 sm:px-7 border-b border-[#2B1B1E]/[0.07] dark:border-white/[0.08] bg-[#FFFAF8]/20 dark:bg-[#2A181E]/22 backdrop-blur-md rounded-t-[28px] flex items-center justify-between gap-3 shrink-0 no-print"
        >
          {/* Left Context: Mobile Menu + Current View / Project Breadcrumb + Client Local Time */}
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 -ml-1 text-[#5C454A] dark:text-[#E7D8D4] hover:text-[#2B1B1E] dark:hover:text-white rounded-full shrink-0"
              aria-label="Open navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>

            <div className="flex items-center gap-2 min-w-0 text-[13px]">
              {/* View Breadcrumb */}
              <span className="inline-flex items-center gap-1.5 font-semibold text-[#2B1B1E] dark:text-[#FBF6F4] whitespace-nowrap shrink-0">
                {hubOpen ? (
                  <>
                    <span className="text-[#7A6166] dark:text-[#BFA9A4] font-medium">Tools</span>
                    <span className="text-[#2B1B1E]/25 dark:text-white/25" aria-hidden="true">
                      /
                    </span>
                    <span
                      data-cadence-keep-bg="true"
                      className="inline-flex items-center gap-1.5 h-6.5 px-2.5 rounded-full border border-[#8A2C46]/25 bg-[#8A2C46]/10 dark:bg-[#8A2C46]/30 text-[12px] font-medium text-[#8A2C46] dark:text-[#F6C4D1]"
                    >
                      <Globe className="w-3.5 h-3.5 shrink-0" />
                      <span>Inbox Hub</span>
                    </span>
                  </>
                ) : (
                  <>
                    {currentViewMeta.index && (
                      <span className="font-mono tabular-nums text-[11px] font-semibold text-[#8A2C46] dark:text-[#F09AB0]">
                        {currentViewMeta.index}
                      </span>
                    )}
                    {currentViewMeta.group && (
                      <>
                        <span className="text-[#7A6166] dark:text-[#BFA9A4] font-medium">
                          {currentViewMeta.group}
                        </span>
                        <span className="text-[#2B1B1E]/25 dark:text-white/25" aria-hidden="true">
                          /
                        </span>
                      </>
                    )}
                    {currentViewMeta.group === 'Tools' ? (
                      <span
                        data-cadence-keep-bg="true"
                        className="inline-flex items-center h-6.5 px-2.5 rounded-full border border-[#8A2C46]/25 bg-[#8A2C46]/10 dark:bg-[#8A2C46]/30 text-[12px] font-medium text-[#8A2C46] dark:text-[#F6C4D1]"
                      >
                        {currentViewMeta.label}
                      </span>
                    ) : (
                      <span>{currentViewMeta.label}</span>
                    )}
                  </>
                )}
              </span>

              {/* Project / Client Scope Context */}
              {!hubOpen && (
                <div className="hidden md:flex items-center gap-2 min-w-0 text-[#7A6166] dark:text-[#BFA9A4]">
                  <span className="text-[#2B1B1E]/25 dark:text-white/25" aria-hidden="true">
                    /
                  </span>
                  {selectedProject ? (
                    <button
                      type="button"
                      onClick={() => setInspectedItem({ kind: 'project', id: selectedProject.id })}
                      title="Inspect project details"
                      className="inline-flex items-center gap-1.5 min-w-0 hover:text-[#2B1B1E] dark:hover:text-white transition-colors"
                    >
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: selectedProject.color }}
                        aria-hidden="true"
                      />
                      <span className="truncate max-w-[220px] xl:max-w-[280px] font-medium text-[#422D32] dark:text-[#F2E7E3]">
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
                      className="truncate max-w-[180px] font-medium text-[#422D32] dark:text-[#F2E7E3] hover:text-[#8A2C46] dark:hover:text-[#F09AB0] transition-colors"
                    >
                      {headerClient.name}
                    </button>
                  ) : (
                    <span className="truncate text-[#7A6166] dark:text-[#BFA9A4]">
                      All Projects
                    </span>
                  )}

                  {headerClientLocalTime && (
                    <span
                      title={headerClientLocalTime.statusLabel}
                      className="inline-flex items-center gap-1.5 pl-2 border-l border-[#2B1B1E]/15 dark:border-white/15 font-mono tabular-nums text-[11.5px] text-[#5C454A] dark:text-[#D9C7C2] whitespace-nowrap shrink-0"
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                          headerClientLocalTime.isBusinessHours
                            ? 'bg-emerald-500'
                            : 'bg-amber-500'
                        }`}
                        aria-hidden="true"
                      />
                      <span>{headerClientLocalTime.formattedTime}</span>
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Right Instrumentation Pills: Live Timer (off-focus) + Meeting + Auto-Track + PC Power (W) + Sync Status */}
          <div className="flex items-center gap-1.5 shrink-0 text-[12px]">
            {/* Live Timer Pill when viewing another tab or Inbox Hub */}
            {activeTimer && (hubOpen || activeTab !== 'focus') && (
              <button
                type="button"
                onClick={() => handleSelectWorkspaceTab('focus')}
                title="Jump back to Focus Watch"
                data-cadence-keep-bg="true"
                className="inline-flex items-center gap-1.5 h-7.5 px-3 rounded-full border border-[#8A2C46]/35 bg-[#8A2C46] text-white font-sans tabular-nums text-[12px] font-bold hover:bg-[#74243A] shrink-0 transition-colors shadow-[0_4px_12px_-4px_rgba(138,44,70,0.5)]"
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    activeTimer.isPaused
                      ? 'bg-amber-300'
                      : 'bg-white animate-pulse'
                  }`}
                  aria-hidden="true"
                />
                <span>{formatTimerClock(elapsedSeconds)}</span>
                {activeTimer.autoPausedIdle && (
                  <span className="text-[11px] font-sans font-medium text-amber-200">
                    · Idle
                  </span>
                )}
              </button>
            )}

            {/* Active Meeting Transcription Indicator */}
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
                className="inline-flex items-center gap-1.5 h-7.5 px-3 rounded-full border border-rose-500/40 bg-rose-500/12 font-mono tabular-nums text-[11.5px] font-medium text-rose-700 dark:text-rose-300 hover:bg-rose-500/20 transition-colors whitespace-nowrap shrink-0"
              >
                <span
                  className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse shrink-0"
                  aria-hidden="true"
                />
                {isMeetingListening ? (
                  <MeetingHeaderElapsedLabel
                    label={
                      (autoStartedMeeting || detectedMeeting)?.platform === 'teams'
                        ? 'Teams'
                        : (autoStartedMeeting || detectedMeeting)?.platform === 'zoom'
                          ? 'Zoom'
                          : (autoStartedMeeting || detectedMeeting)?.platform === 'meet'
                            ? 'Meet'
                            : 'Meeting'
                    }
                  />
                ) : (
                  <span>Summarizing...</span>
                )}
              </button>
            )}

            {/* Auto-Track Instrumentation Pill + Live Countdown + Toggle */}
            <div className="inline-flex items-center rounded-full overflow-hidden shrink-0">
              <button
                type="button"
                onClick={() => handleSelectWorkspaceTab('focus')}
                title={autoStatusMeta.tooltip}
                data-cadence-keep-radius="true"
                data-cadence-keep-bg="true"
                className={`hidden sm:inline-flex items-center gap-1.5 h-7.5 px-3 rounded-l-full border border-r-0 text-[11.5px] font-medium font-mono tabular-nums max-w-[175px] md:max-w-[215px] xl:max-w-[260px] transition-colors ${autoStatusMeta.badgeClass}`}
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
                data-cadence-keep-radius="true"
                data-cadence-keep-bg={autoDisplayEnabled ? 'true' : undefined}
                title={
                  autoDisplayEnabled
                    ? 'Auto-Display Tracking is ON (30s switch buffer, 1m idle guard). Click to turn OFF.'
                    : 'Auto-Display Tracking is OFF. Click to turn ON automatic screen window tracking.'
                }
                className={`inline-flex items-center justify-center gap-1 h-7.5 px-2.5 rounded-full sm:rounded-l-none sm:rounded-r-full border text-[11.5px] font-mono font-medium transition-colors whitespace-nowrap shrink-0 ${
                  autoDisplayEnabled
                    ? 'border-[#8A2C46]/30 bg-[#8A2C46]/12 dark:bg-[#8A2C46]/30 text-[#8A2C46] dark:text-[#F6C4D1] hover:bg-[#8A2C46]/20'
                    : 'border-white/60 dark:border-white/12 bg-white/65 dark:bg-white/[0.06] text-[#7A6166] dark:text-[#BFA9A4] hover:text-[#2B1B1E] dark:hover:text-white'
                }`}
              >
                {autoDisplayEnabled ? (
                  <Monitor className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <MonitorOff className="w-3.5 h-3.5 shrink-0" />
                )}
                <span className="hidden xl:inline">{autoDisplayEnabled ? 'ON' : 'OFF'}</span>
              </button>
            </div>

            {/* PC Power (W) Readout */}
            <button
              type="button"
              onClick={() => handleOpenSettings('device_power')}
              title={
                livePowerTelemetry
                  ? `${livePowerTelemetry.deviceId || deviceId} (${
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
                    } — Click to configure Power Profile`
                  : 'PC Power telemetry (live wattage sensors active in Cadence Desktop) — Click to configure Power Profile'
              }
              className="hidden md:inline-flex items-center gap-1.5 h-7.5 px-3 rounded-full border border-white/65 dark:border-white/12 bg-white/65 dark:bg-white/[0.07] font-mono tabular-nums text-[11.5px] text-[#2B1B1E] dark:text-[#FBF6F4] hover:border-amber-500/45 transition-colors whitespace-nowrap shrink-0"
            >
              <Zap
                className="w-3 h-3 text-amber-600 dark:text-amber-400 shrink-0"
                aria-hidden="true"
              />
              <span>
                {livePowerTelemetry ? `${Math.round(livePowerTelemetry.watts)}W` : '—W'}
              </span>
            </button>

            {/* Sync Status Pill */}
            <button
              type="button"
              disabled={syncingJson}
              onClick={() => void handleQuickSync()}
              title={syncTooltip}
              aria-label="Sync workspace backup"
              className="inline-flex items-center gap-1.5 h-7.5 px-3 rounded-full border border-white/65 dark:border-white/12 bg-white/65 dark:bg-white/[0.07] text-[11.5px] font-medium text-[#2B1B1E] dark:text-[#FBF6F4] hover:bg-white dark:hover:bg-white/[0.12] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
            >
              {syncingJson ? (
                <RefreshCw className="w-3 h-3 animate-spin text-[#8A2C46] dark:text-[#F09AB0] shrink-0" />
              ) : (
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    syncFeedback?.type === 'err'
                      ? 'bg-rose-500'
                      : hasBackupPath || syncFeedback?.type === 'ok'
                        ? 'bg-emerald-500'
                        : 'bg-[#BFA9A4]'
                  }`}
                  aria-hidden="true"
                />
              )}
              <span
                className={`max-w-[110px] truncate ${
                  syncFeedback?.type === 'err'
                    ? 'text-rose-600 dark:text-rose-400'
                    : syncFeedback?.type === 'ok'
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : ''
                }`}
              >
                {syncingJson
                  ? 'Syncing...'
                  : syncFeedback
                    ? syncFeedback.text
                    : hasBackupPath
                      ? 'Synced'
                      : 'Sync'}
              </span>
            </button>
          </div>
        </header>

        <WorkspaceTabBar
          openTabs={openTabs}
          activeTabId={currentOpenTabId}
          unreadAlertCount={unreadAlertCount}
          isMeetingListening={isMeetingListening}
          onSelectTab={handleSelectOpenTab}
          onCloseTab={handleCloseOpenTab}
          onCloseAllTabs={handleCloseAllTabs}
        />

        {/* Main Viewport Canvas */}
        <main
          className={`flex-1 min-w-0 bg-transparent dark:bg-transparent ${
            activeTab === 'overview' && !hubOpen ? '' : 'cadence-drafting-grid'
          } ${isFullHeightView ? 'min-h-0 flex flex-col' : ''}`}
        >
          {hubOpen ? (
            <Suspense fallback={<div className="p-6"><ViewLoadingFallback /></div>}>
              <InboxBrowserHubModal
                onReadyReply={handleReadyReplyFromOpenMessage}
                onOpenSettings={() => handleOpenSettings('ai_integrations')}
              />
            </Suspense>
          ) : (
            <>
              {activeTab === 'focus' && (
                <FocusWorkspaceView
                  selectedProjectId={selectedProjectId}
                  selectedClientId={selectedClientId}
                  onSelectProject={setSelectedProjectId}
                  onOpenManualEntry={handleOpenManualEntry}
                  onOpenPopoutOverlay={() => setPopoutTriggerNonce((n) => n + 1)}
                  isPopoutOpen={isPopoutOpen}
                  onOpenWrapUp={() => setWrapUpOpen(true)}
                  onDraftCheckIn={handleDraftCheckIn}
                  onInspectItem={setInspectedItem}
                  onOpenTaskQuadMenu={setQuadMenuRequest}
                  quickAddFocusNonce={quickAddFocusNonce}
                />
              )}

              {activeTab === 'settings' && (
                <Suspense fallback={<div className="p-6"><ViewLoadingFallback /></div>}>
                  <SettingsView
                    initialCategory={settingsCategory}
                    onCategoryChange={setSettingsCategory}
                    onClose={() => setActiveTab('focus')}
                  />
                </Suspense>
              )}

              {activeTab !== 'focus' && activeTab !== 'settings' && (
                <div className="max-w-[1360px] w-full mx-auto px-4 sm:px-7 py-4 sm:py-5 pb-20">
                  <Suspense fallback={<ViewLoadingFallback />}>
                    {activeTab === 'overview' && (
                      <OverviewView
                        selectedProjectId={selectedProjectId}
                        selectedClientId={selectedClientId}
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
                        onOpenTaskQuadMenu={setQuadMenuRequest}
                        onOpenAddProject={() =>
                          setCreateModal({
                            kind: 'project',
                            clientId:
                              selectedClientId && selectedClientId !== '__unassigned__'
                                ? selectedClientId
                                : null,
                          })
                        }
                        onQuickAddTask={handleQuickAddTask}
                      />
                    )}
                    {activeTab === 'timer' && (
                      <TimerLogsView
                        selectedProjectId={selectedProjectId}
                        onOpenManualEntry={handleOpenManualEntry}
                        onInspectItem={setInspectedItem}
                        onOpenTaskQuadMenu={setQuadMenuRequest}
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
                        onOpenTaskQuadMenu={setQuadMenuRequest}
                      />
                    )}
                    {activeTab === 'reports' && (
                      <WeeklyReportView
                        selectedProjectId={selectedProjectId}
                        changeSheetRequest={changeSheetRequest}
                      />
                    )}
                    {activeTab === 'insights' && (
                      <AiInsightsView onOpenSettings={() => handleOpenSettings('ai_integrations')} />
                    )}
                    {activeTab === 'email' && (
                      <EmailReplyView
                        selectedProjectId={selectedProjectId}
                        onOpenSettings={() => handleOpenSettings('ai_integrations')}
                        checkInRequest={checkInRequest}
                        taskUpdateRequest={taskUpdateRequest}
                        readyReplyRequest={readyReplyRequest}
                        onConsumeCheckIn={() => setCheckInRequest(null)}
                        onConsumeTaskUpdate={() => setTaskUpdateRequest(null)}
                        onConsumeReadyReply={clearReadyReplyRequest}
                      />
                    )}
                    {activeTab === 'meetings' && (
                      <MeetingMinutesView
                        selectedProjectId={selectedProjectId}
                        onOpenSettings={() => handleOpenSettings('ai_integrations')}
                      />
                    )}
                    {activeTab === 'finance' && (
                      <FinanceView
                        onOpenSettings={() => handleOpenSettings('ai_integrations')}
                        onInspectItem={setInspectedItem}
                        onOpenInboxHub={(platform) => openInboxHub(platform)}
                      />
                    )}
                    {activeTab === 'timezone' && <TimeZoneCompareView />}
                    {activeTab === 'chat_refiner' && (
                      <QuickChatRefinerView
                        selectedProjectId={selectedProjectId}
                        onOpenSettings={() => handleOpenSettings('ai_integrations')}
                        onInsertedToScratchpad={() => {}}
                      />
                    )}
                    {activeTab === 'scratchpad' && (
                      <EngineeringScratchpadView selectedProjectId={selectedProjectId} />
                    )}
                    {activeTab === 'quote_estimator' && (
                      <QuoteEstimatorView
                        onProjectCreated={(projectId) => {
                          setSelectedProjectId(projectId);
                          setActiveTab('focus');
                        }}
                      />
                    )}
                    {activeTab === 'ai_instructor' && (
                      <AiInstructorView
                        onOpenSettings={() => handleOpenSettings('ai_integrations')}
                      />
                    )}
                  </Suspense>
                </div>
              )}
            </>
          )}
        </main>
      </div>
      </div>

      {/* Pop-up recording log overlay (hidden by default; toggled from bottom bar or desktop PiP) */}
      {(showFloatingTimerOverlay || isPopoutOpen || popoutTriggerNonce > 0) && (
        <Suspense fallback={null}>
          <FloatingTimerOverlay
            visible={showFloatingTimerOverlay}
            onHide={() => setShowFloatingTimerOverlay(false)}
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
          className="fixed top-16 right-4 z-50 w-72 bg-white dark:bg-cadence-card border border-slate-200 dark:border-cadence-border rounded-xl px-4 py-3 shadow-lg flex items-start gap-3 no-print"
        >
          <Bell className="w-4 h-4 text-sky-600 dark:text-cadence-cyan mt-0.5 shrink-0" />
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold text-slate-900 dark:text-cadence-text">
              {activeReminder.title}
            </p>
            <p className="mt-0.5 text-[12.5px] text-slate-500 dark:text-cadence-muted truncate">
              {activeReminder.subtitle}
            </p>
          </div>
          <button
            type="button"
            onClick={dismissReminder}
            aria-label="Dismiss reminder"
            className="p-0.5 text-slate-400 hover:text-slate-700 dark:text-cadence-muted dark:hover:text-cadence-text rounded"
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
          } right-4 z-50 w-80 sm:w-96 bg-white dark:bg-cadence-card border border-sky-500/45 dark:border-cadence-cyan/50 rounded-xl p-3.5 shadow-[0_12px_32px_-8px_rgba(66,213,245,0.28)] ring-1 ring-sky-500/20 dark:ring-cadence-cyan/20 no-print`}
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
            defaultProjectId={manualEntryDefaults?.projectId ?? selectedProject?.id}
            defaultTaskId={manualEntryDefaults?.taskId}
            defaultSubTaskId={manualEntryDefaults?.subTaskId}
            defaultDescription={manualEntryDefaults?.description}
            defaultBillable={manualEntryDefaults?.billable}
            onClose={() => {
              setManualModalOpen(false);
              setEditingEntry(null);
              setManualEntryDefaults(null);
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

      {bottomCaptureRequest && (
        <Suspense fallback={null}>
          <ScreenCaptureModal
            open
            task={bottomCaptureRequest.task}
            subTask={bottomCaptureRequest.subTask}
            slot={bottomCaptureRequest.slot}
            onClose={() => setBottomCaptureRequest(null)}
          />
        </Suspense>
      )}

      {/* 3ds Max-style 4-Quadrant CAD Context Menu for Tasks, Sub-tasks, Projects, Clients & Time Logs */}
      <TaskQuadMenu
        request={quadMenuRequest}
        onClose={() => setQuadMenuRequest(null)}
        onInspectItem={setInspectedItem}
        onLaunchCapture={(req) => {
          if (hubOpen) {
            closeInboxHub();
          }
          setBottomCaptureRequest(req);
        }}
        onOpenManualLog={handleOpenManualLogFromQuad}
        onExportChangeSheet={handleExportChangeSheetFromQuad}
        onDraftClientUpdate={handleDraftTaskUpdateFromQuad}
        onFocusProject={(projectId) => {
          setSelectedProjectId(projectId);
          setActiveTab('focus');
        }}
        onOpenProjectLogs={(projectId) => {
          setSelectedProjectId(projectId);
          setActiveTab('timer');
        }}
        onOpenAddProject={(clientId) => setCreateModal({ kind: 'project', clientId })}
        onEditTimeEntry={(entry) => handleOpenManualEntry(entry)}
      />

      {/* CAD-style floating Copy / Paste context window for editable fields and text selections */}
      <GlobalClipboardMenu />

      {/* Persistent 32px CAD-Style Bottom Telemetry & Command Bar */}
      <BottomTelemetryBar
        selectedProjectId={selectedProjectId}
        syncFeedback={syncFeedback}
        showFloatingTimer={showFloatingTimerOverlay}
        onToggleFloatingTimer={() => setShowFloatingTimerOverlay((v) => !v)}
        onQuickSync={() => void handleQuickSync()}
        onOpenManualEntry={() => handleOpenManualEntry(null)}
        onQuickAddTask={handleQuickAddTask}
        onLaunchRegionCapture={(req) => {
          if (hubOpen) {
            closeInboxHub();
          }
          setBottomCaptureRequest(req);
        }}
        onJumpToFocus={() => handleSelectWorkspaceTab('focus')}
        onOpenPowerSettings={() => handleOpenSettings('device_power')}
      />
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
